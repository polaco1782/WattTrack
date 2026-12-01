# WattTrack

**DIY energy monitoring with PZEM, ESP and Node-RED**

WattTrack reads a legacy Peacefair PZEM-004T meter and sends measurements over MQTT to Node-RED. InfluxDB stores the data behind a dashboard for recent readings, metric history, monthly consumption, time-of-week patterns and optional estimated energy charges. Use the synthetic demo to try the whole stack before connecting hardware. Automatic RGE tariffs and ntfy silence alerts are [optional](docs/linux-setup.md#official-rge-rates-and-optional-ntfy).

## Dashboard screenshots

![WattTrack overview with synthetic data](docs/screenshots/overview.png)

The [gallery](docs/screenshots/README.md) shows the current Raspberry Pi dashboard layout in Node-RED Dashboard 2.0, rendered locally with synthetic data. No household data was used. The standalone demo in this repository uses a separate, lightweight dashboard.

[Energy costs](docs/screenshots/costs.png) · [Consumption history](docs/screenshots/history-kwh.png) · [Temperature and humidity](docs/screenshots/dht.png) · [All eight screenshots](docs/screenshots/README.md)

## Start with the demo

Run the following from a fresh checkout as a regular Linux user with Node.js 22+, Docker Engine and Docker Compose v2. Port 1880 must be available. The [Linux guide](docs/linux-setup.md) covers Debian and Ubuntu prerequisites, credentials, separate deployments and verification.

```bash
node scripts/setup.cjs --demo
cp -n stack/tariffs.example.json runtime/config/tariffs.json
docker compose -p watttrack-demo up -d
docker compose -p watttrack-demo logs --tail=25 node-red
```

After Node-RED connects to the broker, publish the demo history and the scalar smoke sample.

```bash
docker compose -p watttrack-demo exec -T node-red node /opt/pzem/scripts/publish-demo.cjs --history
docker compose -p watttrack-demo exec -T node-red node /opt/pzem/scripts/publish-demo.cjs --smoke
node scripts/verify.cjs --history
```

Open `http://127.0.0.1:1880/` and enter the dashboard login from `runtime/secrets.json` in your browser. Open the credential file locally with a trusted editor. Use a separate checkout and Compose project for real measurements.

## Guides

| Guide | What it covers |
| --- | --- |
| [Linux setup](docs/linux-setup.md) | Docker Compose, import the flow, bind only approved interfaces, configure tariffs and alerts, troubleshoot and roll back |
| [Hardware and firmware](docs/hardware.md) | Original ESP evidence, legacy protocol, low-voltage reference schematic and both PlatformIO builds |
| [Telemetry and data quality](docs/telemetry.md) | MQTT contract, units, timestamps, counter handling, history, retention and costs |
| [Agent deployment](docs/agent-deployment.md) | End-to-end checklist for an authorized SSH deployment and USB flash |
| [Source observations](docs/source-notes.md) | Observations, uncertain hardware facts, reference design choices and dependency licenses |
| [Verification](docs/verification.md) | Commands, results and limits of the tests |

## Repository layout

```text
firmware/                  Standalone PlatformIO ESP examples
stack/node-red/             Importable flow, InfluxDB integration and dashboard
stack/mosquitto/            Broker configuration
scripts/                   Setup, demo publisher and verifier
tests/                    Clean native integration and Chromium checks
docs/                     Installation, hardware, schematic and synthetic screenshots
```

## Electrical safety

Have a qualified electrician handle the mains and CT installation with the equipment de-energized and the supplier's instructions for the exact meter and matched CT. Start with the software-only demo. The firmware targets the legacy PZEM protocol and the [hardware guide](docs/hardware.md) explains how to identify the interface.
