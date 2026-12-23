//! TerminalChat relay server entry point.
//!
//! Responsibilities are intentionally tiny (zero-knowledge relay):
//! accept exactly the two configured users, shuttle opaque encrypted
//! envelopes between them, hold undeliverable envelopes in RAM until the
//! recipient confirms encrypted local storage, and broadcast presence.
//!
//! The relay is "temporary" by construction: state lives only in process
//! memory, nothing is ever written to disk, and a restart clears all queues
//! (clients re-send anything the relay never acknowledged with `Receipt`).

use std::sync::Arc;

use anyhow::{Context, Result};
use clap::Parser;
use tokio::net::TcpListener;
use tracing::{error, info};

use terminalchat_relay::config::RelayConfig;
use terminalchat_relay::hub::{self, Hub};

#[derive(Parser)]
#[command(name = "terminalchat-relay", about = "TerminalChat zero-knowledge relay", version)]
struct Cli {
    /// Path to relay.config.json. Falls back to $TERMINALCHAT_RELAY_CONFIG,
    /// then ./relay.config.json.
    #[arg(short, long)]
    config: Option<std::path::PathBuf>,
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let cli = Cli::parse();
    let config = RelayConfig::load(cli.config)?;
    let bind = config.bind.clone();
    let hub = Arc::new(Hub::new(config));

    let listener = TcpListener::bind(&bind)
        .await
        .with_context(|| format!("failed to bind relay on {bind}"))?;
    info!("TerminalChat relay listening on {bind}");
    info!("state is in-memory only; restarting clears all queues");

    loop {
        match listener.accept().await {
            Ok((stream, addr)) => {
                let hub = Arc::clone(&hub);
                tokio::spawn(async move {
                    if let Err(e) = hub::handle_connection(hub, stream, addr).await {
                        info!("connection {addr} closed: {e:#}");
                    }
                });
            }
            Err(e) => {
                error!("accept failed: {e}");
            }
        }
    }
}
