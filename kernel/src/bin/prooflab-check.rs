use std::io::{BufRead, Write};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input = std::io::stdin().lock();
    let mut output = std::io::stdout().lock();
    match std::env::args().nth(1).as_deref() {
        Some("--arguments") => {
            let request = serde_json::from_reader(input)?;
            serde_json::to_writer(output, &prooflab_kernel::argument_completion(&request))?;
        }
        Some("--inline") => {
            let request = serde_json::from_reader(input)?;
            serde_json::to_writer(output, &prooflab_kernel::inline_completion(request))?;
        }
        Some("--serve-arguments") => {
            for line in input.lines() {
                let result = serde_json::from_str(&line?)
                    .ok()
                    .and_then(|request| prooflab_kernel::argument_completion(&request));
                serde_json::to_writer(&mut output, &result)?;
                output.write_all(b"\n")?;
                output.flush()?;
            }
        }
        Some("--serve") => {
            for line in input.lines() {
                let line = line?;
                match serde_json::from_str(&line) {
                    Ok(request) => {
                        serde_json::to_writer(&mut output, &prooflab_kernel::check_warm(&request))?
                    }
                    Err(_) => output.write_all(b"null")?,
                }
                output.write_all(b"\n")?;
                output.flush()?;
            }
        }
        _ => {
            let request = serde_json::from_reader(input)?;
            serde_json::to_writer(output, &prooflab_kernel::check(&request))?;
        }
    }
    Ok(())
}
