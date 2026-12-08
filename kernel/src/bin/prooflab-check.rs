fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input = std::io::stdin().lock();
    let output = std::io::stdout().lock();
    if std::env::args().nth(1).as_deref() == Some("--arguments") {
        let request = serde_json::from_reader(input)?;
        serde_json::to_writer(output, &prooflab_kernel::argument_completion(&request))?;
    } else if std::env::args().nth(1).as_deref() == Some("--inline") {
        let request = serde_json::from_reader(input)?;
        serde_json::to_writer(output, &prooflab_kernel::inline_completion(request))?;
    } else {
        let request = serde_json::from_reader(input)?;
        serde_json::to_writer(output, &prooflab_kernel::check(&request))?;
    }
    Ok(())
}
