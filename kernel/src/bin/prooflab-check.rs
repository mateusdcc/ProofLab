fn main() -> Result<(), Box<dyn std::error::Error>> {
    let request = serde_json::from_reader(std::io::stdin().lock())?;
    serde_json::to_writer(std::io::stdout().lock(), &prooflab_kernel::check(&request))?;
    Ok(())
}
