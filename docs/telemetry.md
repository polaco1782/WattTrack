# Telemetry and data quality

## MQTT contract

WattTrack subscribes to `pzem/ref/<device-id>/<field>`. Each firmware publication is MQTT 3.1.1, QoS 1, retained, and contains a decimal text value. A device ID is a lowercase alphanumeric identifier with optional hyphens, up to 32 characters. The default here is `meter-01`.

| Field suffix | Unit | Meaning |
| --- | --- | --- |
| `voltage` | V | Meter RMS voltage |
| `current` | A | Meter RMS current |
| `power` | W | Active power |
| `energy` | Wh | Integer cumulative active energy from the meter |
| `temperature` | °C | Optional DHT or compatible ambient reading |
| `humidity` | % RH | Optional relative humidity |

A separate sensor publisher can use the same decimal contract for `temperature` and `humidity` under an approved writer identity with access to that namespace. The example firmware publishes the four PZEM values. Frequency and power factor are outside the verified legacy telemetry contract. Cost is calculated downstream.

The synthetic setup recognizes one extra topic, `pzem/ref/demo-meter/sample`, carrying a JSON object with `time` as Unix milliseconds and `fields` as numeric metrics. This path is enabled only in a dedicated `--demo` installation. The generator uses a fixed mathematical pattern, one counter decrease and synthetic outages. It writes hourly history, half-hourly data for the last seven days and five-minute data for the last two days through the actual broker. Replaying the same demo anchor writes the same historical Influx points. Use your own live measurements to build real history in a separate installation.

## Storage and interpretation

- InfluxDB OSS 2.x stores points in organization `pzem-reference`, bucket `energy`, measurement `pzem`, tagged with `device`. The setup creates a **400-day** retention period. Check the bucket setting before changing retention. Expired raw samples age out, so preserving longer history requires a deliberate backup or downsampling plan.
- Node-RED timestamps live measurements in UTC at reception. Run a synchronized clock on the Linux host. The legacy payload has no source timestamp or publication ID. MQTT retransmission can make duplicate scalar samples, and reconnect replay of retained messages is skipped to avoid treating an old value as new. Values absent from a publication stay absent. Firmware does no offline buffering.
- Input guards reject unknown names, malformed payloads, negative meter readings and values beyond broad reference bounds. A queue batches authenticated Influx writes and retries transient failures. Its memory is limited to 5,000 queued points, with newer input dropped when full. Node-RED acknowledgment and a durable database write are separate, so an outage or restart can lose data. The authenticated report exposes counts for validation failures, queue drops and write errors since runtime start.
- Metric charts show means of populated 5-minute, 30-minute or one-hour bins. History low, mean and high summarize those bin values. The cumulative meter counter is displayed in kWh and the energy history shows observed interval consumption in kWh. Missing buckets break the chart line. The unit conversion is `1 kWh = 1000 Wh`.
- Energy is the sum of nonnegative changes between adjacent counter readings whose separation stays within 60 seconds in the 10-second live configuration. Demo mode uses 90 minutes to accommodate hourly backfill. An excessive gap or a decrease contributes no Wh. Decreases can represent reset, rollover or replacement and are counted. The displayed missing time is the duration of rejected intervals between recorded readings. Leading and trailing time without a pair has no inferred duration. This produces conservative observed totals, which can be lower than the energy actually consumed. Dashboard staleness uses the most recent energy counter.
- A valid delta is attributed to the bin containing the newer reading. Monthly totals use calendar months in the selected dashboard timezone, with the leading and current months potentially partial. Blank months have no observed intervals. The heatmap averages energy by weekday and clock hour across only populated hourly bins. The partial current month and previous full month are shown separately. Time is stored in UTC and displayed in UTC or `America/Sao_Paulo`.

## Estimated cost

With a tariff file present, each month uses `observed kWh × (base BRL/kWh + flag BRL per 100 kWh ÷ 100)`. The `defaultBasePerKwh` applies in months with no override, with a flag add-on of zero when no monthly entry is provided. Set actual effective monthly rates and explicit flag values if you use the cost estimate. A month is a calendar month, independent of billing cycles. Taxes, tiering, fixed charges, demand and other bill components are outside this estimate. Use [ANEEL's public flag information](https://www.gov.br/aneel/pt-br/assuntos/tarifas/bandeiras-tarifarias) and the [open datasets for activations and add-ons](https://dadosabertos.aneel.gov.br/pt_BR/dataset/bandeiras-tarifarias).
