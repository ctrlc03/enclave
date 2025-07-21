use anyhow::Result;
use indicatif::ProgressBar;
use tokio::time::{sleep, Duration};

// Sleep in between spinner update and set the new text
pub async fn sleep_and_update_spinner(spinner: &ProgressBar, msg: String) -> Result<()> {
    sleep(Duration::from_millis(500)).await;

    spinner.suspend(|| {
        println!("\n✅ {}...", msg);
    });

    spinner.set_message(msg);

    Ok(())
}

// log a message if verbose mode is enabled
pub fn log_if_verbose(verbose: bool, message: String) -> Result<()> {
    if verbose {
        println!("{}", message);
    }

    Ok(())
}
