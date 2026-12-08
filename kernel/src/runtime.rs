use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

pub(crate) const MATHLIB_MODULES: &[&str] = &[
    "Mathlib.Algebra.Order.Archimedean.Real.Basic",
    "Mathlib.Algebra.BigOperators.Ring.Finset",
    "Mathlib.Tactic.Linarith",
    "Mathlib.Tactic.Ring",
    "Mathlib.Tactic.NormNum",
    "Mathlib.Tactic.Positivity",
];

fn home() -> Option<PathBuf> {
    env::var_os("HOME")
        .or_else(|| env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

pub(crate) fn lean_executable(name: &str) -> PathBuf {
    let override_var = if name == "lake" {
        "PROOFLAB_LAKE"
    } else {
        "PROOFLAB_LEAN"
    };
    if let Some(path) = env::var_os(override_var) {
        return path.into();
    }
    let binary = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };
    let elan = env::var_os("ELAN_HOME")
        .map(PathBuf::from)
        .or_else(|| home().map(|home| home.join(".elan")));
    let candidate = elan.map(|elan| elan.join("bin").join(&binary));
    candidate
        .filter(|path| path.is_file())
        .unwrap_or_else(|| PathBuf::from(binary))
}

pub(crate) fn mathlib_project() -> Option<PathBuf> {
    env::var_os("PROOFLAB_MATHLIB_PROJECT")
        .map(PathBuf::from)
        .or_else(|| {
            let shared = env::var_os("XDG_DATA_HOME")
                .map(PathBuf::from)
                .or_else(|| home().map(|home| home.join(".local/share")))?;
            Some(shared.join("prooflab/mathlib"))
        })
}

fn modules_available(project: &Path) -> bool {
    let build = ".lake/build/lib/lean";
    let packages = project.join(".lake/packages/mathlib").join(build);
    let project_build = project.join(build);
    MATHLIB_MODULES.iter().all(|module| {
        let file = module.replace('.', "/") + ".olean";
        packages.join(&file).is_file() || project_build.join(&file).is_file()
    })
}

pub fn mathlib_runtime_ready() -> bool {
    mathlib_project().is_some_and(|path| modules_available(&path))
}

fn install_command(project: &Path, arguments: &[&str]) -> Result<(), String> {
    let result = Command::new(lean_executable("lake"))
        .args(arguments)
        .env("MATHLIB_NO_CACHE_ON_UPDATE", "1")
        .current_dir(project)
        .output()
        .map_err(|error| {
            format!("Could not launch Lake. Install Lean through Elan and retry. {error}")
        })?;
    if result.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&result.stderr);
    let stdout = String::from_utf8_lossy(&result.stdout);
    let details = stderr
        .lines()
        .chain(stdout.lines())
        .filter(|line| {
            let line = line.to_ascii_lowercase();
            line.contains("error") || line.contains("failed") || line.contains("permission")
        })
        .take(6)
        .collect::<Vec<_>>()
        .join("\n");
    Err(format!(
        "Lake failed while installing the Mathlib runtime. {details}"
    ))
}

pub fn install_mathlib_runtime() -> Result<(), String> {
    static INSTALL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _installing = INSTALL
        .lock()
        .map_err(|_| "Mathlib setup could not acquire its lock.")?;
    if mathlib_runtime_ready() {
        return Ok(());
    }
    if env::var_os("PROOFLAB_MATHLIB_PROJECT").is_some() {
        return Err("The configured PROOFLAB_MATHLIB_PROJECT is missing the required compiled Mathlib modules. Build the configured project or remove the override to install the bundled runtime.".into());
    }
    let project = mathlib_project().ok_or("Could not determine the Mathlib runtime directory.")?;
    fs::create_dir_all(&project).map_err(|error| error.to_string())?;
    for (name, contents) in [
        ("lakefile.toml", include_str!("../runtime/lakefile.toml")),
        ("lean-toolchain", include_str!("../runtime/lean-toolchain")),
    ] {
        let file = project.join(name);
        match fs::read_to_string(&file) {
            Ok(saved) if saved != contents => {
                return Err(format!(
                    "The existing runtime configuration differs from ProofLab’s pinned version at {}.",
                    file.display()
                ));
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                fs::write(file, contents).map_err(|error| error.to_string())?;
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    install_command(&project, &["update"])?;
    let mut cache = vec!["exe", "cache", "get"];
    cache.extend(MATHLIB_MODULES);
    install_command(&project, &cache)?;
    mathlib_runtime_ready()
        .then_some(())
        .ok_or_else(|| "Lake finished but the required Mathlib modules are missing.".into())
}
