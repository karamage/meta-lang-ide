//! `meta-data`: convert between `.meta` source and `meta-spec/v1` JSON.

use std::io::Read;
use std::process::ExitCode;

use meta_ide_core::{data, engine};

const USAGE: &str = "\
Convert meta-lang specs to structured data and back.

usage:
  meta-data to-json   [FILE]   .meta source -> meta-spec/v1 JSON
  meta-data from-json [FILE]   meta-spec/v1 JSON -> formatted .meta source
  meta-data schema             print the JSON Schema

FILE defaults to standard input.";

fn read(path: Option<&String>) -> Result<String, String> {
    match path {
        Some(p) => std::fs::read_to_string(p).map_err(|e| format!("{p}: {e}")),
        None => {
            let mut s = String::new();
            std::io::stdin()
                .read_to_string(&mut s)
                .map_err(|e| e.to_string())?;
            Ok(s)
        }
    }
}

fn run(args: &[String]) -> Result<String, String> {
    let pretty = |v| serde_json::to_string_pretty(&v).map_err(|e| e.to_string());
    match args.first().map(String::as_str) {
        Some("to-json") => pretty(engine::to_data(&read(args.get(1))?)?),
        Some("from-json") => {
            let v = serde_json::from_str(&read(args.get(1))?).map_err(|e| e.to_string())?;
            let text = engine::from_data(&v, None)?;
            Ok(text.as_str().unwrap_or_default().trim_end().to_string())
        }
        Some("schema") => pretty(data::schema()),
        _ => Err(USAGE.into()),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(out) => {
            println!("{out}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::from(2)
        }
    }
}
