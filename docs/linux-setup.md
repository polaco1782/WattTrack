# Linux setup

## 1. Prepare the host

Use a supported 64-bit Linux distribution. Debian and Ubuntu are examples. The host uses standard Linux tools independently of the container base images and the hardware that runs them. Confirm the host architecture and look for existing services before installation.

```bash
cat /etc/os-release
uname -m
id
ss -ltn
```

Install Git, CA certificates, `curl` and an SSH client using the distribution package manager. Install Node.js 22 or newer for the local setup scripts. Install Docker Engine and the Compose v2 plugin using the official guide for your exact distribution and release. Check `docker context show` and verify that the Docker instance belongs to the intended host. Use your approved access method for Docker. Access to the standard Docker daemon has broad host privileges. [Docker for Debian](https://docs.docker.com/engine/install/debian/) · [Docker for Ubuntu](https://docs.docker.com/engine/install/ubuntu/) · [Docker Compose plugin](https://docs.docker.com/compose/install/linux/) · [Node.js downloads](https://nodejs.org/en/download)

```bash
git --version
node --version
docker version
docker compose version
docker compose ls
```

Run the rest of the commands as the regular user who owns the checkout. Use a new directory and project name to keep this stack separate from any existing MQTT broker, Node-RED deployment or InfluxDB database. These images are pinned by release tag in `compose.yaml`. See the [verification record](verification.md) for the environments tested.

## 2. Initialize a checkout

Open a terminal in this repository. Use `--demo` for a new synthetic installation. For an installation with your own meter, choose a device ID using lowercase letters, numbers and hyphens. Use the same ID in the ESP firmware.

```bash
# Synthetic installation
node scripts/setup.cjs --demo

# Run this in a different clean checkout for a physical meter
node scripts/setup.cjs --device-id=meter-01
```

Setup generates random credentials in `runtime/secrets.json`, a broker password file and ACL, and `.env` with your UID/GID and host port mappings. The setup command is safe to rerun with the same mode and device. It preserves existing credentials. Every service starts inside the dedicated Compose project. InfluxDB stays on the isolated Compose network. The browser, editor and MQTT host ports bind to loopback by default. If a port is already in use, edit the corresponding `PZEM_DASHBOARD_PORT` or `PZEM_MQTT_PORT` in `.env` before starting.

Use a local editor or password manager to read `runtime/secrets.json` and enter the appropriate keys in the destination app. Store runtime files privately. The MQTT writer can publish only under its assigned device namespace and the reader can only read that namespace. The InfluxDB bootstrap token has operator scope inside this dedicated instance. The implementation uses it for reads and writes, so keep the database port private and secure the runtime directory.

## 3. Start the stack and verify it

For the synthetic checkout, optionally copy the fictional rate example, then run the project with a dedicated name.

```bash
cp -n stack/tariffs.example.json runtime/config/tariffs.json
docker compose -p watttrack-demo config --quiet
docker compose -p watttrack-demo up -d
docker compose -p watttrack-demo ps
docker compose -p watttrack-demo logs --tail=25 node-red
```

Node-RED initializes an empty InfluxDB over its private HTTP API and starts the starter flow. Wait for the `Connected to broker` log before publishing. From another terminal on the same host, run the following commands.

```bash
docker compose -p watttrack-demo exec -T node-red node /opt/pzem/scripts/publish-demo.cjs --history
docker compose -p watttrack-demo exec -T node-red node /opt/pzem/scripts/publish-demo.cjs --smoke
node scripts/verify.cjs --history
```

If you changed the dashboard host port, set the non-secret URL when running the verifier, for example `PZEM_TEST_URL=http://127.0.0.1:21880/ node scripts/verify.cjs --history`. The verifier checks both login surfaces, the bundled flow, and the synthetic readings visible after writing and querying InfluxDB.

Open `/` for the dashboard and `/admin/` for the Node-RED editor on the configured dashboard port. A remote server can keep its services on loopback. Use an SSH local port forward from your workstation after verifying the host identity.

```bash
ssh -N -L 1880:127.0.0.1:1880 <ssh-user>@<host>
```

Source tags relevant to compatibility are [Node-RED's Debian image](https://hub.docker.com/layers/nodered/node-red/4.1.1-debian/images/sha256-6760fe578f4942a37f1fcbaa9a70ca85c3e8baf8efaf41409c876b1d29c4de0e), [InfluxDB OSS 2.x](https://www.influxdata.com/downloads/) and [the Mosquitto official image](https://hub.docker.com/_/eclipse-mosquitto).

## 4. Connect your meter

In the separate physical-meter checkout, omit the copied demo rates unless you want a clearly understood placeholder and run the same Compose commands with a dedicated project name such as `watttrack-meter`. Choose a different dashboard and MQTT host port if both installations share a host. Configure the actual local tariff file separately if desired.

For the ESP to reach the server, set `PZEM_MQTT_BIND` in `.env` to the host's appropriate private LAN address. Confirm the intended interface, firewall and ESP access first. Leave the broker closed to other networks. Standard MQTT in this reference is plain TCP, so keep the network path trusted and isolated. Recreate the broker after changing the mapping, then use the approved LAN address and host port in the [firmware configuration](hardware.md#compile-and-connect). Dashboard and database bindings use independent settings.

## Importing the Node-RED flow

The standard launch copies `stack/node-red/flows.json` into the dedicated Node-RED data directory on the first start. It preserves the working copy on later starts. In an isolated Node-RED runtime with `settings.js`, `service.cjs`, `public/`, the configured environment, and access to this MQTT broker and InfluxDB, open **Menu → Import → select a file to import** and choose the same JSON. Import it as a new flow, set the MQTT reader credentials in the broker config node, then deploy. The flow uses core nodes. Its function nodes require the global `energyService` configured in the supplied `settings.js`. Run a single copy per runtime, since the flow registers `/` and the other dashboard routes. The default launch seeds the broker credential file under `runtime/node-red/` with mode `0600`; Node-RED manages its encrypted credential store when it saves the flow. Keep that directory private.

## Optional rates, flags and alerts

- Place your local `tariffs.json` under `runtime/config/` and restart Node-RED. Use `stack/tariffs.example.json` as the shape of the file. Its values are fictional. The displayed estimate uses the configured base rate and a monthly flag charge. Real rates and flags come from the applicable supplier and public ANEEL sources. [ANEEL tariff flags](https://www.gov.br/aneel/pt-br/assuntos/tarifas/bandeiras-tarifarias) · [ANEEL open data](https://dadosabertos.aneel.gov.br/pt_BR/dataset/bandeiras-tarifarias)
- The optional `PZEM_TIME_ZONE` value in a local Compose override can be `UTC` or `America/Sao_Paulo`. If a tariff file specifies a timezone, use the same timezone in the override. Restart Node-RED to load changes.
- Alerts are disabled by default. A local Compose override can set `PZEM_ALERT_STALE_SECONDS` and/or `PZEM_ALERT_POWER_W` as strings in `services.node-red.environment`; set either to `0` to disable it. Alerts appear in the authenticated dashboard. These local threshold alerts do not send anything externally.

### Official RGE rates and optional ntfy

- In a **real meter** checkout only, set `PZEM_RGE_AUTO=1` in `.env` to replace the local example rates with official RGE B1 residential rates in Brasília time. Node-RED reads the ANEEL base tariff and flag and the [RGE monthly PIS/Cofins table](https://www.cpfl.com.br/rge/pis-cofins) at startup and hourly. It keeps the last confirmed entries when a source fails, does not carry over a prior month's tax rates, and recalculates costs for the retained Influx history without rewriting observations. Pending tariff or tax values are left blank and explained in the dashboard. The 2026 tax model assumes RGE B1 above 50 kWh per bill without exemptions; it is not a full bill or a model for the 2027 tax rules.
- To opt into external silence alerts, use `PZEM_NTFY_TOPIC` in `.env` with a dedicated topic on `ntfy.sh` (12–64 letters, digits, underscores or hyphens). Prefer an access-controlled topic and store its optional `ntfyToken` only in `runtime/secrets.json`. Treat an unauthenticated topic as public. Notifications have a generic message, no readings, and request no server-side caching. The monitor checks every 15 seconds and attempts one notification after more than five minutes without fresh power, energy, voltage, or current traffic. Fresh traffic rearms it; retained packets and ambient readings do not. The Pi and Node-RED must be running to send an alert.
- Recreate the Node-RED service after changing `.env`. Existing installations keep their working flow on disk. To upgrade an unmodified reference flow, back up the existing flow and credentials and deploy the updated reference flow in the Node-RED editor. If you customized the flow, back it up and add only the two new maintenance timer/function pairs from the bundled export to the existing tab. Do not run a second copy of the HTTP routes. Both features remain inactive for demo installs.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Node-RED restarts repeatedly | Use `docker compose -p <project> ps` and inspect the Node-RED log locally. Confirm `.env` UID/GID and permissions on privately owned `runtime/`, the pinned image, port availability, and database startup. |
| Influx credentials or bucket mismatch | Confirm that the Compose project name and `runtime/` are the pair from the original setup. Restore their protected backup or start an independent project from a clean directory. |
| Broker refuses the ESP | Check the private host binding, firewall, correct host port, writer username/password and the assigned device namespace. The MQTT credentials differ from browser credentials. |
| Dashboard says “Waiting for data” | Confirm `Connected to broker`, check Node-RED startup and wait for a fresh publication. Retained replays are ignored. In demo mode run the smoke test. In meter mode use serial diagnostics. |
| Meter reports failed reads | Check the exact PZEM revision and protocol, serial address, UART pins and electrical interface with the board's documentation. Have a qualified electrician handle inspection of the mains side. |
| Cost is Off | Check the optional file's name, location, shape, currency and timezone, then restart Node-RED. |
| Contiguous power or energy suddenly disappears | Check broker reachability, clock synchronization, recent counter reads and Influx write errors. The dashboard preserves holes. See [telemetry](telemetry.md). |

## Stop, back up and roll back

Run `docker compose -p <project> down` from the project directory to stop only this stack. Its named database volumes and local `runtime/` remain available. Preserve the exact Compose project name when restarting. Take a protected service-consistent Influx backup and a protected copy of `runtime/` and `.env` before changing versions or moving hosts. To revert a configuration update, restore the previous configuration after stopping this project and resume with the original versions and volumes. Treat volume deletion or any data reset as a separate, explicit operation.
