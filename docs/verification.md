# Verification record

## Firmware

Tested on Linux x86-64 with PlatformIO Core 6.2.0. The local toolchain's ESP32 `esptool` needed its `intelhex` Python package. The command below adds the missing package to an isolated directory. With an existing working PlatformIO environment, run `pio run -d firmware` directly.

```bash
"$PIO_PYTHON" -m pip install --target /tmp/watttrack-pio-python intelhex==2.3.0
PYTHONPATH=/tmp/watttrack-pio-python pio run -d firmware -j 6
```

| Build | Result | ELF memory report |
| --- | --- | --- |
| `nodemcuv2` (`espressif8266@4.2.1`) | `SUCCESS` | RAM 28,460 / 81,920 B, flash 277,551 / 1,044,464 B |
| `esp32dev` (`espressif32@6.13.0`) | `SUCCESS` | RAM 25,360 / 327,680 B, flash 365,537 / 1,310,720 B |

The first attempt hit a library `config.h` name collision. The public code uses `local_config.h`. Builds used the blank example configuration. Physical flashing, mains/CT installation, and measurement and electrical bench tests remain pending.

## Clean native integration

The tested host was Fedora 44 x86-64 with Node.js 24.18.0, Node-RED 4.1.1, Eclipse Mosquitto 2.0.22 from the official image, and InfluxDB OSS 2.10.1 (`db5102ec64`) from the official Linux release. The Node-RED working directory and the broker and database were created fresh. The test uses the shipped Node-RED `launch.sh`, sample flow and service, moving Linux process paths and ports to temporary equivalents. It starts and stops all services on loopback. Debian and Ubuntu are covered by the setup instructions. The native integration was run on Fedora.

Install the test tooling in an isolated directory. Set `WATTTRACK_TEST_MOSQUITTO` and `WATTTRACK_TEST_INFLUXD` to the executable paths for those services. The Mosquitto test used the amd64 image manifest `sha256:8c7d1b58606baca19f7e5ccbaececac9a92f34ae6c56e7ce3b8f78a05cf98210`, run with its matching musl loader and libraries. The InfluxDB Linux binary came from the [official release download](https://www.influxdata.com/downloads/) and its archive passed the published SHA-256 check.

```bash
mkdir -p /tmp/watttrack-tools
npm --prefix /tmp/watttrack-tools install --no-audit --no-fund --save-exact \
  node-red@4.1.1 mqtt@5.14.1 playwright@1.58.2
export PZEM_NPM_DIR=/tmp/watttrack-tools/node_modules
export PLAYWRIGHT_BROWSERS_PATH=/tmp/watttrack-tools/browsers
/tmp/watttrack-tools/node_modules/.bin/playwright install chromium
export WATTTRACK_TEST_MOSQUITTO=/path/to/mosquitto
export WATTTRACK_TEST_INFLUXD=/path/to/influxd
PZEM_SCREENSHOT_DIR=/tmp/watttrack-captures bash tests/native-integration.sh
```

The final run used Playwright Chromium 145.0.7632.6 and exited 0. The demo count varies with the anchor and calendar boundary. This run produced the following output.

```text
PASS: repeating local setup preserved the credential file.
Broker acknowledged 9363 synthetic samples.
Published synthetic scalar power=777 W at QoS 1 and one invalid voltage for the verifier.
PASS: dashboard and editor auth enforced; editor API returned the bundled flow.
PASS: MQTT scalar → Node-RED → real InfluxDB → report returned 777 W; invalid value rejected; alerts off.
PASS: 13 calendar months, 168 heatmap cells, one counter decrease, gaps, and both DHT fields.
PASS: optional rate and flag calculation returned BRL estimates.
PASS: Chromium rendered desktop overview, energy history and monthly patterns, plus a mobile overview without overflow.
```

The tests assert authentication and input rejection, the seven-day report density, real persistence through InfluxDB queries, the exact synthetic counter decrease, and the configured monthly flag formula when the example month is in range. Chromium exercised page navigation, metric/range selection, plotted pixels for both trend charts, the cost table, the 168-cell heatmap and the mobile layout. The three checked-in screenshots are direct PNG captures. All have the **Synthetic example data** label. PNG inspection found no ancillary metadata chunks.

## Compose and source access

`docker compose --env-file <generated-env> -p watttrack-demo config --quiet` passed using Compose v2.39.4. A separate Docker 28.5.2 rootless `docker compose -p watttrack-compose-test up -d` test used a scratch directory, private loopback ports and test-only UID mapping. Image extraction with `--storage-driver=vfs` ended with `failed to register layer: disk quota exceeded`. A retry with `--storage-driver=overlay2` stopped before container startup with `overlay is not supported for Rootless with SELinux`. Container execution on the target distribution remains unverified. The three services completed the clean native integration above.

An SSH probe to the existing deployment reached the configured host but returned `Permission denied (publickey,password,keyboard-interactive)`. Local firmware plus saved flow/configuration and dashboard code were inspected for the source observations. The live flow, effective running settings and physical hardware could not be verified. Tests used independent synthetic services. The repository is local for review.

The Git review checked all tracked paths and blobs, the proprietary-source credential candidates available locally, template and fixture ownership, the single-commit author metadata, and the absence of remotes, runtime files or private datasets. The PNGs were reviewed visually and byte-checked for ancillary chunks.

## Optional tariff and silence regression

```sh
node --test tests/optional-services.cjs
```

These tests exercise dated official rates, incomplete tax tables, recovery of prior cost estimates, stale-source cache retention, and the five-minute silence alert using synthetic meter input and mocked notification receipts. The fixture does not send live notifications.
