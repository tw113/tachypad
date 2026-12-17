// Fetches the start of a web page so a pasted URL can become a link titled with the page's
// name. Only the <head> is needed: reading stops there, or after 512 KB, or after 6 seconds.
// No cookies are sent, so a page behind a sign-in gives its sign-in page's title.

use std::net::{IpAddr, ToSocketAddrs};
use std::time::Duration;

const LIMIT: usize = 512 * 1024;

/// Private, loopback, and link-local addresses are not fetched. A pasted link should not
/// be able to reach the machine, the local network, or a cloud metadata service.
fn blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, _, _] = ip.octets();
            ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.is_unspecified()
                || ip.is_multicast()
                || a == 0
                || (a == 100 && (b & 0b1100_0000) == 64) // 100.64.0.0/10
        }
        IpAddr::V6(ip) => {
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_unicast_link_local()
                || ip.is_unique_local()
                || ip.is_multicast()
        }
    }
}

fn blocked_name(host: &str) -> bool {
    let host = host.trim_matches(['[', ']']).trim_end_matches('.').to_ascii_lowercase();
    host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host == "metadata.google.internal"
        || host == "metadata.internal"
}

/// Rejects a URL whose host is not a public http(s) address, including after DNS.
pub fn public_http_url(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "only http and https links".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("only http and https links".into());
    }
    let host = parsed.host_str().ok_or("missing host")?;
    if blocked_name(host) {
        return Err("that address is not fetched".into());
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    let lookup = host.trim_matches(['[', ']']);
    let mut saw = false;
    for addr in (lookup, port).to_socket_addrs().map_err(|e| e.to_string())? {
        saw = true;
        if blocked_ip(addr.ip()) {
            return Err("that address is not fetched".into());
        }
    }
    if !saw {
        return Err("could not resolve that address".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::public_http_url;

    #[test]
    fn private_and_local_addresses_are_refused() {
        for url in [
            "http://127.0.0.1/",
            "http://10.1.2.3/",
            "http://192.168.1.9/title",
            "http://169.254.169.254/latest",
            "http://[::1]/",
            "http://localhost/",
            "file:///C:/notes.md",
            "http://metadata.google.internal/",
        ] {
            assert!(public_http_url(url).is_err(), "{url}");
        }
    }
}

#[tauri::command]
pub async fn fetch_page_head(url: String) -> Result<String, String> {
    public_http_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if public_http_url(attempt.url().as_str()).is_err() || attempt.previous().len() >= 5 {
                attempt.error("that address is not fetched")
            } else {
                attempt.follow()
            }
        }))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Tachypad")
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
