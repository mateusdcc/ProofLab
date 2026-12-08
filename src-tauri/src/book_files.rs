use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    thread,
    time::Duration,
};
use wait_timeout::ChildExt;

const CATALOG: &str = "mateusdcc/prooflab-marketplace";
const MAX_FILE: u64 = 1_048_576;

fn identifier(text: &str, extra: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || extra.contains(value))
}

fn allowed_path(repository: &str, reference: &str, path: &str) -> bool {
    let Some((owner, name)) = repository.split_once('/') else {
        return false;
    };
    if owner.len() > 39
        || name.len() > 100
        || !identifier(owner, "-")
        || !owner.as_bytes()[0].is_ascii_alphanumeric()
        || !identifier(name, "_.-")
        || matches!(name, "." | "..")
    {
        return false;
    }
    if repository == CATALOG && reference == "main" && path == "catalog.json" {
        return true;
    }
    if reference.len() != 40
        || !reference
            .bytes()
            .all(|value| value.is_ascii_digit() || (b'a'..=b'f').contains(&value))
    {
        return false;
    }
    if path == "book.json" {
        return true;
    }
    if path.len() > 200 {
        return false;
    }
    let mut segments = path.rsplit('/');
    let Some(stem) = segments.next().and_then(|file| file.strip_suffix(".toml")) else {
        return false;
    };
    !stem.starts_with('.') && identifier(stem, "_.-") && segments.all(|part| identifier(part, "_-"))
}

fn github_cli() -> Command {
    // A macOS bundle opened from Finder doesn't always inherit Homebrew's PATH.
    for candidate in ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"] {
        if cfg!(target_os = "macos") && Path::new(candidate).is_file() {
            return Command::new(candidate);
        }
    }
    Command::new("gh")
}

fn read_file(repository: &str, reference: &str, path: &str) -> Result<String, String> {
    if !allowed_path(repository, reference, path) {
        return Err(
            "Expected a catalog, book manifest, or TOML deck from a pinned GitHub release.".into(),
        );
    }
    let endpoint = format!("repos/{repository}/contents/{path}?ref={reference}");
    let mut child = github_cli()
        .args([
            "api",
            "--hostname",
            "github.com",
            "--method",
            "GET",
            "-H",
            "Accept: application/vnd.github.raw+json",
            &endpoint,
        ])
        .env("GH_PROMPT_DISABLED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Install GitHub CLI (gh) and sign in to read the marketplace.".to_owned())?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Could not read GitHub CLI output.")?;
    let reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout.take(MAX_FILE + 1).read_to_end(&mut bytes)?;
        Ok::<_, std::io::Error>(bytes)
    });
    let status = match child.wait_timeout(Duration::from_secs(20)) {
        Ok(Some(status)) => status,
        _ => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("GitHub did not respond in time. Try refreshing the marketplace.".into());
        }
    };
    let bytes = reader
        .join()
        .map_err(|_| "Could not read GitHub CLI output.")?
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_FILE {
        return Err("Each marketplace file must be 1 MB or smaller.".into());
    }
    if !status.success() {
        return Err(format!(
            "GitHub couldn’t read {path} in {repository}. Check repository access and gh auth status."
        ));
    }
    String::from_utf8(bytes).map_err(|_| "Marketplace files must be UTF-8 text.".to_owned())
}

#[tauri::command]
pub(crate) async fn read_book_file(
    repository: String,
    git_ref: String,
    path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_file(&repository, &git_ref, &path))
        .await
        .map_err(|error| error.to_string())?
}
