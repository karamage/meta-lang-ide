//! Finds every hole in a decision table, not just the first witness, and
//! describes the holes as the fewest rows that would close them.

use std::collections::BTreeSet;

use meta_lang::sema::domain::{collect_pat_ints, explicit_int_bounds};
use meta_lang::sema::{matches_pat, SemanticModel, Ty, Val};
use meta_lang::syntax::ast::DecisionDecl;

/// Give up beyond this many input partitions.
const MAX_CELLS: usize = 40_000;

/// One indivisible slice of a parameter's domain.
#[derive(Clone)]
enum Atom {
    Name(String, Val),
    /// Inclusive; `None` is unbounded.
    Ints(Option<i64>, Option<i64>),
}

impl Atom {
    fn sample(&self) -> Val {
        match self {
            Atom::Name(_, v) => v.clone(),
            Atom::Ints(lo, hi) => Val::Int(lo.or(*hi).unwrap_or(0)),
        }
    }
}

fn atoms(ty: &Ty, model: &SemanticModel, cuts: &BTreeSet<i64>) -> Option<Vec<Atom>> {
    match ty.base() {
        Ty::Bool => Some(
            [true, false]
                .map(|b| Atom::Name(b.to_string(), Val::Bool(b)))
                .to_vec(),
        ),
        Ty::Enum(name) => Some(
            model
                .enums
                .get(name)?
                .variants
                .iter()
                .map(|v| {
                    let val = Val::Enum {
                        ty: name.clone(),
                        variant: v.clone(),
                    };
                    Atom::Name(v.clone(), val)
                })
                .collect(),
        ),
        Ty::Int => {
            let bounds = explicit_int_bounds(ty);
            let (lo, hi) = match bounds {
                Some((l, h)) => ((l != i64::MIN).then_some(l), (h != i64::MAX).then_some(h)),
                None => (None, None),
            };
            // Every mentioned constant may start or end a range, so split
            // before and after each one.
            let mut starts: BTreeSet<i64> = BTreeSet::new();
            for c in cuts {
                starts.insert(*c);
                starts.insert(c.checked_add(1)?);
            }
            let starts: Vec<i64> = starts
                .into_iter()
                .filter(|s| lo.is_none_or(|l| *s > l) && hi.is_none_or(|h| *s <= h))
                .collect();
            let mut out = Vec::new();
            let mut from = lo;
            for s in starts {
                out.push(Atom::Ints(from, Some(s - 1)));
                from = Some(s);
            }
            out.push(Atom::Ints(from, hi));
            Some(out)
        }
        _ => None,
    }
}

/// A box of uncovered inputs: the atom indices it spans in each dimension.
type Hole = Vec<BTreeSet<usize>>;

/// Rows (one pattern per parameter) that cover exactly the uncovered inputs,
/// or `None` when a parameter's type cannot be partitioned.
pub fn missing_rows(d: &DecisionDecl, model: &SemanticModel) -> Option<Vec<Vec<String>>> {
    let dims: Vec<Vec<Atom>> = d
        .params
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let mut cuts = BTreeSet::new();
            for r in &d.rows {
                collect_pat_ints(r.pats.get(i)?, &mut cuts);
            }
            atoms(&model.resolve_type_expr_pure(&p.ty)?, model, &cuts)
        })
        .collect::<Option<_>>()?;
    let total = dims
        .iter()
        .try_fold(1usize, |n, d| n.checked_mul(d.len()))
        .filter(|n| *n <= MAX_CELLS)?;

    let mut holes: Vec<Hole> = Vec::new();
    for n in 0..total {
        let mut rest = n;
        let mut at = vec![0; dims.len()];
        for (slot, dim) in at.iter_mut().zip(&dims).rev() {
            *slot = rest % dim.len();
            rest /= dim.len();
        }
        let vals: Vec<Val> = at.iter().zip(&dims).map(|(i, d)| d[*i].sample()).collect();
        let covered = d.rows.iter().any(|r| {
            r.pats.len() == vals.len() && r.pats.iter().zip(&vals).all(|(p, v)| matches_pat(v, p))
        });
        if !covered {
            holes.push(at.into_iter().map(|i| BTreeSet::from([i])).collect());
        }
        if holes.len() > 4_000 {
            return None;
        }
    }

    // Merge boxes that differ in a single dimension until nothing merges,
    // last dimension first so numeric ranges fuse before enums do.
    for dim in (0..dims.len()).rev() {
        let mut merged: Vec<Hole> = Vec::new();
        for h in holes {
            let same = merged.iter_mut().find(|m| {
                m.iter()
                    .zip(&h)
                    .enumerate()
                    .all(|(i, (a, b))| i == dim || a == b)
            });
            match same {
                Some(m) => m[dim].extend(&h[dim]),
                None => merged.push(h),
            }
        }
        holes = merged;
    }

    let mut rows = Vec::new();
    for h in holes {
        let cells: Vec<Vec<String>> = h.iter().zip(&dims).map(|(s, d)| patterns(s, d)).collect();
        // Split numeric gaps (`0..=4` and `8..=9`) into one row each.
        let mut acc: Vec<Vec<String>> = vec![Vec::new()];
        for options in cells {
            acc = acc
                .into_iter()
                .flat_map(|row| {
                    options.iter().map(move |o| {
                        let mut r = row.clone();
                        r.push(o.clone());
                        r
                    })
                })
                .collect();
        }
        rows.extend(acc);
    }
    Some(rows)
}

fn patterns(set: &BTreeSet<usize>, dim: &[Atom]) -> Vec<String> {
    if set.len() == dim.len() {
        return vec!["_".into()];
    }
    if matches!(dim[0], Atom::Name(..)) {
        let names: Vec<&str> = set
            .iter()
            .filter_map(|i| match &dim[*i] {
                Atom::Name(n, _) => Some(n.as_str()),
                Atom::Ints(..) => None,
            })
            .collect();
        return vec![names.join(", ")];
    }
    let mut runs: Vec<(Option<i64>, Option<i64>, usize)> = Vec::new();
    for i in set {
        if let Atom::Ints(lo, hi) = dim[*i] {
            match runs.last_mut() {
                Some((_, end, last)) if *last + 1 == *i => {
                    *end = hi;
                    *last = *i;
                }
                _ => runs.push((lo, hi, *i)),
            }
        }
    }
    runs.into_iter()
        .map(|(lo, hi, _)| match (lo, hi) {
            (Some(a), Some(b)) if a == b => a.to_string(),
            (Some(a), Some(b)) => format!("{a}..={b}"),
            (Some(a), None) => format!(">= {a}"),
            (None, Some(b)) => format!("<= {b}"),
            (None, None) => "_".into(),
        })
        .collect()
}
