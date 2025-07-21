mod copy;
mod file_utils;
mod git;
mod logging;
mod package_json;
mod pkgman;

use anyhow::Result;
use copy::Filter;
use file_utils::{chmod_recursive, delete_path, move_file, remove_all_files_in_dir};
use git::parse_git_url;
use indicatif::ProgressBar;
use logging::{log_if_verbose, sleep_and_update_spinner};
use package_json::DependencyType;
use pkgman::PkgMan;
use std::path::PathBuf;
use std::process::exit;
use std::{env, vec};
use tokio::fs;
use tokio::time::Duration;

// const GIT_URL: &str = "https://github.com/gnosisguild/enclave.git#ry/support-alterations-2";
const DEFAULT_TEMPLATE_URL: &str =
    "https://github.com/gnosisguild/enclave.git#main:templates/default";
const TEMP_DIR: &str = "/tmp/__enclave-tmp-folder.1";
const DEFAULT_TEMPLATE_PATH: &str = ".";
const DEFAULT_BRANCH: &str = "main";

async fn install_enclave(
    cwd: &PathBuf,
    template: Option<String>,
    spinner: ProgressBar,
    verbose: bool,
) -> Result<()> {
    sleep_and_update_spinner(&spinner, "Downloading template".to_string()).await?;
    let repo = parse_git_url(template.unwrap_or(DEFAULT_TEMPLATE_URL.to_string()))?;
    let base_url = repo.base_url;
    let branch = repo.branch.unwrap_or(DEFAULT_BRANCH.to_string());
    let template_path = repo.path.unwrap_or(DEFAULT_TEMPLATE_PATH.to_string());

    log_if_verbose(verbose, "Start git clone...".to_string())?;
    git::shallow_clone(&base_url, &branch, TEMP_DIR, verbose).await?;

    sleep_and_update_spinner(&spinner, "Configuring template".to_string()).await?;

    log_if_verbose(
        verbose,
        "Getting workspace version of enclave...".to_string(),
    )?;
    let evm_version = package_json::get_version_from_package_json(
        &PathBuf::from(TEMP_DIR).join("packages/evm/package.json"),
    )
    .await?;

    log_if_verbose(
        verbose,
        "Getting workspace version of enclave-react...".to_string(),
    )?;
    let react_version = package_json::get_version_from_package_json(
        &PathBuf::from(TEMP_DIR).join("packages/enclave-react/package.json"),
    )
    .await?;

    log_if_verbose(
        verbose,
        "Getting workspace version of enclave-sdk...".to_string(),
    )?;
    let sdk_version = package_json::get_version_from_package_json(
        &PathBuf::from(TEMP_DIR).join("packages/enclave-sdk/package.json"),
    )
    .await?;

    let src = PathBuf::from(TEMP_DIR).join(template_path);

    log_if_verbose(verbose, "Copy with filters...".to_string())?;
    copy::copy_with_filters(
        &src,
        &cwd,
        &vec![
            Filter::new(
                "**/package.json",
                r#""@gnosis-guild/enclave":\s*"[^"]*""#,
                &format!(r#""@gnosis-guild/enclave": "{}""#, evm_version),
            ),
            Filter::new(
                "**/package.json",
                r#""@gnosis-guild/enclave-react":\s*"[^"]*""#,
                &format!(r#""@gnosis-guild/enclave-react": "{}""#, react_version),
            ),
            Filter::new(
                "**/package.json",
                r#""@gnosis-guild/enclave-sdk":\s*"[^"]*""#,
                &format!(r#""@gnosis-guild/enclave-sdk": "{}""#, sdk_version),
            ),
        ],
    )
    .await?;

    log_if_verbose(verbose, "Resetting support folder...".to_string())?;
    delete_path(&cwd.join(".enclave")).await?;

    log_if_verbose(verbose, "Setting up support folders...".to_string())?;
    copy::copy_with_filters(
        &PathBuf::from(TEMP_DIR).join("crates/support-scripts/ctl"),
        &cwd.join(".enclave/support/ctl"),
        &vec![],
    )
    .await?;

    copy::copy_with_filters(
        &PathBuf::from(TEMP_DIR).join("crates/support-scripts/dev"),
        &cwd.join(".enclave/support/dev"),
        &vec![],
    )
    .await?;

    log_if_verbose(verbose, "Removing template ignore files...".to_string())?;
    delete_path(&cwd.join(".gitignore")).await?;

    log_if_verbose(verbose, "Using bak files for ignores...".to_string())?;
    move_file(&cwd.join(".gitignore.bak"), &cwd.join(".gitignore")).await?;

    log_if_verbose(verbose, "Move bak files for workspace...".to_string())?;
    move_file(
        &cwd.join("pnpm-workspace.yaml.bak"),
        &cwd.join("pnpm-workspace.yaml"),
    )
    .await?;

    log_if_verbose(verbose, "Remove lib folder...".to_string())?;
    delete_path(&cwd.join("lib")).await?;

    // We need to make these chmod 777 because the dockerfile needs to be able to successfully
    // write to them. There are better ways to do this but right now this is the most efficient.
    // PRs/Ideas welcome.
    sleep_and_update_spinner(&spinner, "Restoring permissions".to_string()).await?;

    chmod_recursive(&cwd.join("contracts"), "777").await?;
    chmod_recursive(&cwd.join("tests"), "777").await?;

    git::init(&cwd, verbose).await?;

    sleep_and_update_spinner(&spinner, "Setting up submodules".to_string()).await?;

    git::add_submodule(
        &cwd,
        "https://github.com/gnosisguild/risc0-ethereum",
        "lib/risc0-ethereum",
        verbose,
    )
    .await?;

    log_if_verbose(
        verbose,
        "Ensuring @risc0/ethereum is in package.json...".to_string(),
    )?;
    package_json::add_package_to_json(
        &cwd.join("package.json"),
        "@risc0/ethereum",
        "file:lib/risc0-ethereum",
        DependencyType::DevDependencies,
    )
    .await?;

    sleep_and_update_spinner(&spinner, "Installing packages with pnpm".to_string()).await?;

    let npm = PkgMan::new(pkgman::PkgManKind::PNPM)?.with_cwd(&cwd);
    let mut args = vec!["install"];
    if !verbose {
        args.push("--silent");
    }
    npm.run(&args).await?;

    sleep_and_update_spinner(
        &spinner,
        "Adding everything to git and committing".to_string(),
    )
    .await?;

    git::add_all(&cwd, verbose).await?;

    git::commit(&cwd, "Initial Commit", verbose).await?;

    spinner.finish_with_message("\n✅ Complete!");

    Ok(())
}

// Updated execute function to include workspace dependency substitution
pub async fn execute(
    location: Option<PathBuf>,
    template: Option<String>,
    skip_cleanup: bool,
    verbose: bool,
) -> Result<()> {
    println!(
        r"
    ░██████████                       ░██                                  
    ░██                               ░██                                  
    ░██         ░████████   ░███████  ░██  ░██████   ░██    ░██  ░███████  
    ░█████████  ░██    ░██ ░██    ░██ ░██       ░██  ░██    ░██ ░██    ░██ 
    ░██         ░██    ░██ ░██        ░██  ░███████   ░██  ░██  ░█████████ 
    ░██         ░██    ░██ ░██    ░██ ░██ ░██   ░██    ░██░██   ░██        
    ░██████████ ░██    ░██  ░███████  ░██  ░█████░██    ░███     ░███████                                                                                                                                                     
    "
    );
    let spinner = ProgressBar::new_spinner();

    sleep_and_update_spinner(&spinner, "Preparing paths".to_string()).await?;

    spinner.enable_steady_tick(Duration::from_millis(100));

    let mut install_in_current_dir = false;
    let env_current_dir = env::current_dir()?;
    let cwd = match location {
        Some(loc) => {
            if loc.is_absolute() {
                loc
            } else {
                env_current_dir.join(loc)
            }
        }
        None => {
            install_in_current_dir = true;
            env_current_dir
        }
    };

    log_if_verbose(verbose, "Ensuring tmp folder does not exist...".to_string())?;
    if fs::try_exists(TEMP_DIR).await? {
        fs::remove_dir_all(TEMP_DIR).await?;
    }

    log_if_verbose(verbose, "Ensuring cwd is empty...".to_string())?;
    file_utils::ensure_empty_folder(&cwd).await?;

    match install_enclave(&cwd, template, spinner, verbose).await {
        Ok(_) => Ok(()),
        Err(e) => {
            if !skip_cleanup {
                println!("❌ Cleaning up due to error...");
                if install_in_current_dir {
                    remove_all_files_in_dir(&cwd).await?;
                } else {
                    fs::remove_dir_all(&cwd).await?;
                }
            }
            eprintln!("❌ Sorry about this but there was an error running the installer. ");
            eprintln!("❌ Error: {}\n", e);
            eprintln!("Enclave is currently under active development please share this with our team:\n\n  https://github.com/gnosisguild/enclave/issues/new\n");
            exit(1);
        }
    }
}
