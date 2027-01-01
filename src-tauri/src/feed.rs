//! The Feed tab: TikTok's and Instagram's own websites, signed in by the owner like any browser, laid over a part of
//! Quipu's page, with their clutter hidden and a "Save for…" button's answer added (feed/page.js). Nothing is scraped and
//! nothing runs on a server. What both kinds of app share is here: the two sites, the addresses they may open and the
//! script. The desktop shows them in a child webview (feed/desktop.rs), Android in a WebView of its own (feed/phone.rs).

use tauri::Url;

#[cfg(desktop)]
pub mod desktop;
#[cfg(target_os = "android")]
pub mod phone;

const SCRIPT: &str = include_str!("feed/page.js");
const SITES: [&str; 2] = ["https://www.tiktok.com/foryou", "https://www.instagram.com/reels/"];
/// The sites the feed may open, with their subdomains: TikTok, Instagram and the sign-in pages they use.
const HOSTS: [&str; 6] = ["tiktok.com", "tiktokv.com", "instagram.com", "facebook.com", "ttwstatic.com", "byteoversea.com"];

/// The address of a site by its number: TikTok (0) or Instagram (1).
fn site_url(site: u8) -> &'static str {
    SITES.get(site as usize).unwrap_or(&SITES[0])
}

/// Pages the feed may open. Anything else is refused.
fn allowed(u: &Url) -> bool {
    let host = u.host_str().unwrap_or("");
    u.scheme() == "https" && HOSTS.iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_apps_and_their_sign_in_pages() {
        assert!(allowed(&"https://www.tiktok.com/foryou".parse().unwrap()));
        assert!(allowed(&"https://www.instagram.com/reels/".parse().unwrap()));
        assert!(!allowed(&"https://evil.example/".parse().unwrap()));
        assert!(!allowed(&"http://www.tiktok.com/".parse().unwrap()));
        assert!(!allowed(&"https://tiktok.com.evil.example/".parse().unwrap()));
    }

    #[test]
    fn sites_by_number() {
        assert_eq!(site_url(1), SITES[1]);
        assert_eq!(site_url(9), SITES[0]);
        assert!(SITES.iter().all(|s| allowed(&s.parse().unwrap())));
    }
}
