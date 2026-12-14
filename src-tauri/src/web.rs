// Fetches the start of a web page so a pasted URL can become a link titled with the page's
// name. Only the <head> is needed: reading stops there, or after 512 KB, or after 6 seconds.
// No cookies are sent, so a page behind a sign-in gives its sign-in page's title.

use std::time::Duration;

const LIMIT: usize = 512 * 1024;

#[tauri::command]
pub async fn fetch_page_head(url: String) -> Result<String, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("only http and https links".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Tachdown")
        .build()
        .map_err(|e| e.to_string())?;
    let mut res = client
        .get(&url)
        .header("Accept", "text/html,application/xhtml+xml")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }
    let is_html = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map_or(true, |ct| ct.contains("html"));
    if !is_html {
        return Err("not a web page".into());
    }
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        body.extend_from_slice(&chunk);
        if body.len() >= LIMIT || contains_ci(&body, b"</head") {
            break;
        }
    }
    body.truncate(LIMIT);
    Ok(String::from_utf8_lossy(&body).into_owned())
}

fn contains_ci(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w.eq_ignore_ascii_case(needle))
}
