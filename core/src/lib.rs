//! The engine behind meta-lang IDE.
//!
//! It links the real [`meta_lang`] compiler, so the browser proves exactly what
//! the `meta` command line proves, and adds [`data`]: a structured view of a
//! spec that converts to source text and back.
//!
//! Built for `wasm32-wasip1`, the crate exports [`ffi`], a three-function ABI
//! that exchanges JSON. The host supplies an in-memory file system, which is
//! what lets `include` and repository checks work unchanged in a web page.

pub mod data;
pub mod engine;
pub mod gaps;
pub mod lift;
pub mod render;

/// JSON in, JSON out, over linear memory.
#[cfg(target_arch = "wasm32")]
pub mod ffi {
    use std::path::Path;

    const ROOT: &str = "/ws";

    /// Reserve `len` bytes for a request.
    #[no_mangle]
    pub extern "C" fn meta_alloc(len: usize) -> *mut u8 {
        Box::into_raw(vec![0u8; len].into_boxed_slice()).cast()
    }

    /// Release a buffer from [`meta_alloc`] or [`meta_call`].
    ///
    /// # Safety
    /// `ptr` and `len` must describe exactly one such buffer, released once.
    #[no_mangle]
    pub unsafe extern "C" fn meta_free(ptr: *mut u8, len: usize) {
        drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
    }

    /// Run one request. The answer starts with its length as a little-endian
    /// `u32`; free it with `meta_free(ptr, 4 + length)`.
    ///
    /// # Safety
    /// `ptr` and `len` must describe a buffer from [`meta_alloc`].
    #[no_mangle]
    pub unsafe extern "C" fn meta_call(ptr: *const u8, len: usize) -> *mut u8 {
        let bytes = std::slice::from_raw_parts(ptr, len);
        let answer = match serde_json::from_slice(bytes) {
            Ok(req) => crate::engine::dispatch(Path::new(ROOT), &req),
            Err(e) => serde_json::json!({ "error": e.to_string() }),
        };
        let body = answer.to_string().into_bytes();
        let mut out = Vec::with_capacity(4 + body.len());
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&body);
        Box::into_raw(out.into_boxed_slice()).cast()
    }
}
