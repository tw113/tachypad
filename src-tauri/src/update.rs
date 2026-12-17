//! A newer GitHub release, shown as a small note in the window. Nothing is downloaded
//! or installed here: Download opens the release page. A failed check stays quiet.

use std::time::Duration;

const LATEST: &str = "https://api.github.com/repos/tw113/tachypad/releases/latest";

#[derive(serde::Serialize)]
pub struct Release {
    version: String,
}

/// The latest stable release, when it is newer than this build. Network trouble,
/// a draft, or a pre-release all come back as nothing to show.
#[tauri::command]
pub async fn check_update() -> Option<Release> {
    let body = fetch_latest().await?;
    newer_than(env!("CARGO_PKG_VERSION"), &body)
}

/// Opens the release page for a version the check already reported. The address is
/// built from the numbers, so the window cannot hand this an arbitrary link.
#[tauri::command]
pub fn open_release(version: String) -> Result<(), String> {
    let url = release_page(&version).ok_or("not a release version")?;
    open::that(url).map_err(|e| e.to_string())
}

async fn fetch_latest() -> Option<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::limited(5))
        .user_agent(concat!("Tachypad/", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()?;
    let res = client
        .get(LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .ok()?;
    if !res.status().is_success() || !trusted_release_api(res.url()) {
        return None;
    }
    res.text().await.ok()
}

/// The check follows redirects. Only the GitHub API for this repository's releases counts.
fn trusted_release_api(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("api.github.com")
        && url.path().starts_with("/repos/tw113/tachypad/releases/")
}

fn newer_than(current: &str, body: &str) -> Option<Release> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    if v.get("draft").and_then(|b| b.as_bool()) == Some(true) {
        return None;
    }
    let prerelease = v
        .get("prerelease")
        .and_then(|b| b.as_bool())
        .unwrap_or(false);
    let tag = v.get("tag_name").and_then(|t| t.as_str()).unwrap_or("");
    Some(Release {
        version: newer_version(current, tag, prerelease)?,
    })
}

/// `v1.2.3` or `1.2.3`, and only when it is ahead of this build. A pre-release suffix is ignored.
fn newer_version(current: &str, tag: &str, prerelease: bool) -> Option<String> {
    if prerelease {
        return None;
    }
    let latest = parse_version(tag)?;
    if latest > parse_version(current)? {
        let (major, minor, patch) = latest;
        Some(format!("{major}.{minor}.{patch}"))
    } else {
        None
    }
}

fn parse_version(s: &str) -> Option<(u64, u64, u64)> {
    let s = s.trim();
    let s = s
        .strip_prefix('v')
        .or_else(|| s.strip_prefix('V'))
        .unwrap_or(s);
    let mut parts = s.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

fn release_page(version: &str) -> Option<String> {
    let (major, minor, patch) = parse_version(version)?;
    Some(format!(
        "https://github.com/tw113/tachypad/releases/tag/v{major}.{minor}.{patch}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(tag: &str, extra: &str) -> String {
        format!(r#"{{"tag_name":"{tag}","draft":false,"prerelease":false{extra}}}"#)
    }

    #[test]
    fn same_or_older_release_is_quiet() {
        assert!(newer_than("0.1.0", &body("v0.1.0", "")).is_none());
        assert!(newer_than("0.2.0", &body("v0.1.9", "")).is_none());
        assert!(newer_than("1.0.0", &body("v0.9.9", "")).is_none());
    }

    #[test]
    fn newer_tag_is_the_version_to_show() {
        let release = newer_than("0.1.0", &body("v0.2.0", "")).unwrap();
        assert_eq!(release.version, "0.2.0");
        assert_eq!(
            newer_than("0.1.9", &body("v0.1.10", "")).unwrap().version,
            "0.1.10"
        );
        assert_eq!(
            newer_than("0.9.9", &body("1.0.0", "")).unwrap().version,
            "1.0.0"
        );
    }

    #[test]
    fn drafts_prereleases_and_odd_tags_are_quiet() {
        assert!(newer_than(
            "0.1.0",
            r#"{"tag_name":"v0.2.0","draft":true,"prerelease":false}"#
        )
        .is_none());
        assert!(newer_than(
            "0.1.0",
            r#"{"tag_name":"v0.2.0","draft":false,"prerelease":true}"#
        )
        .is_none());
        assert!(newer_than("0.1.0", &body("v0.2.0-rc.1", "")).is_none());
        assert!(newer_than("0.1.0", &body("v0.2", "")).is_none());
        assert!(newer_than("0.1.0", "not json").is_none());
    }

    #[test]
    fn the_download_page_is_built_from_the_numbers() {
        assert_eq!(
            release_page("0.2.0").as_deref(),
            Some("https://github.com/tw113/tachypad/releases/tag/v0.2.0")
        );
        assert_eq!(
            release_page("v0.2.0").as_deref(),
            Some("https://github.com/tw113/tachypad/releases/tag/v0.2.0")
        );
        assert!(release_page("0.2.0;https://evil.example").is_none());
        assert!(release_page("https://evil.example").is_none());
    }

    #[test]
    fn only_this_repositorys_release_api_is_trusted() {
        let ok = reqwest::Url::parse("https://api.github.com/repos/tw113/tachypad/releases/latest")
            .unwrap();
        let moved =
            reqwest::Url::parse("https://api.github.com/repos/tw113/tachypad/releases/485128796")
                .unwrap();
        let other =
            reqwest::Url::parse("https://api.github.com/repos/other/tachypad/releases/latest")
                .unwrap();
        let web = reqwest::Url::parse("https://github.com/tw113/tachypad/releases/latest").unwrap();
        assert!(trusted_release_api(&ok));
        assert!(trusted_release_api(&moved));
        assert!(!trusted_release_api(&other));
        assert!(!trusted_release_api(&web));
    }
}
