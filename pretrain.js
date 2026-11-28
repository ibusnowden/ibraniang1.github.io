const repo = "ibusnowden/ibraniang1.github.io";
const branch = "pretrain-metrics";
const dashboard = document.querySelector("#run-dashboard");
const status = document.querySelector("#feed-status");
const select = document.querySelector("#run-select");
const message = document.querySelector("#run-message");
const panels = [...document.querySelectorAll("[data-series]")];
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const compact = new Intl.NumberFormat(undefined, { notation: "compact" });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const metrics = {
  loss: { unit: "nats/token", x: "tokens" },
  tok_s: { unit: "tokens/s across all GPUs", x: "tokens" },
  bits_per_byte: { unit: "bits/byte", x: "training_tokens" },
  log_perplexity: { unit: "nats/token", x: "training_tokens" },
};
let runs = [];
let lastUpdated = 0;
const runId = (run) => run.id ?? run.job;

function plot(canvas, points, valueLabel) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const style = getComputedStyle(canvas);
  const text = style.color;
  const grid = style.getPropertyValue("--color-border").trim() || text;
  const color = document.documentElement.dataset.theme === "dark" ? "#93c5fd" : "#2563eb";
  const left = 48, right = width - 12, top = 12, bottom = height - 42;
  const [firstX] = points[0];
  const [lastX] = points.at(-1);
  const low = Math.min(...points.map(([, y]) => y));
  const high = Math.max(...points.map(([, y]) => y));
  const spread = high - low || Math.max(Math.abs(high) * .1, .1);
  const min = low - spread * .08;
  const max = high + spread * .08;
  const xPosition = (x) => firstX === lastX ? (left + right) / 2
    : left + (x - firstX) / (lastX - firstX) * (right - left);
  const yPosition = (y) => bottom - (y - min) / (max - min) * (bottom - top);

  ctx.font = "12px system-ui";
  ctx.fillStyle = text;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.strokeStyle = grid;
  for (let i = 0; i <= 4; i++) {
    const value = min + i * (max - min) / 4;
    const y = yPosition(value);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.fillText(compact.format(value), left - 6, y);
  }
  ctx.textAlign = "center";
  const ticks = firstX === lastX ? [firstX] : [firstX, (firstX + lastX) / 2, lastX];
  for (const tick of ticks) ctx.fillText(compact.format(tick), xPosition(tick), bottom + 13);
  ctx.fillText("Training tokens", (left + right) / 2, bottom + 31);

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(xPosition(x), yPosition(y));
    else ctx.lineTo(xPosition(x), yPosition(y));
  });
  ctx.stroke();
  for (const [x, y] of points) {
    ctx.beginPath();
    ctx.arc(xPosition(x), yPosition(y), points.length < 15 ? 3 : 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  canvas.setAttribute("aria-label", `${valueLabel} across ${points.length} logged points. The horizontal axis shows training tokens.`);
}

function renderRun() {
  const run = runs.find((item) => runId(item) === select.value);
  if (!run) return;
  document.querySelector("#run-status").textContent = run.status;
  document.querySelector("#run-id").textContent = runId(run);
  document.querySelector("#job-detail").hidden = !run.job || run.job === runId(run);
  document.querySelector("#job-id").textContent = run.job ?? "—";
  const tokens = Math.max(run.training.at(-1)?.tokens ?? 0, run.validation.at(-1)?.training_tokens ?? 0);
  document.querySelector("#tokens-trained").textContent = tokens ? number.format(tokens) : "—";
  message.hidden = run.training.length > 0 || run.validation.length > 0;
  message.textContent = "This run has yet to report training metrics.";
  for (const panel of panels) {
    const key = panel.dataset.series;
    const { unit, x } = metrics[key];
    const rows = x === "tokens" ? run.training : run.validation;
    const points = rows.filter((row) => Number.isFinite(row[key])).map((row) => [row[x], row[key]]);
    const latest = panel.querySelector("[data-latest]");
    const canvas = panel.querySelector("canvas");
    panel.hidden = !message.hidden;
    canvas.hidden = !points.length;
    if (!points.length) {
      latest.textContent = x === "tokens" ? "Waiting for metrics" : "Waiting for a scored checkpoint";
      continue;
    }
    latest.textContent = `${number.format(points.at(-1)[1])} ${unit}`;
    plot(canvas, points, panel.querySelector("h2").textContent);
  }
}

async function refresh() {
  try {
    let commit;
    try {
      const ref = await fetch(`https://api.github.com/repos/${repo}/git/ref/heads/${branch}`,
        { signal: AbortSignal.timeout(7000) });
      if (ref.ok) commit = (await ref.json()).object.sha;
    } catch {
      // The branch URL still works when the anonymous GitHub API limit is reached.
    }
    const revision = commit ?? `refs/heads/${branch}`;
    const response = await fetch(`https://raw.githubusercontent.com/${repo}/${revision}/runs.json`,
      { signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new Error(`Feed returned ${response.status}`);
    const snapshot = await response.json();
    const updated = Date.parse(snapshot.updated);
    if (updated < lastUpdated) return;
    lastUpdated = updated;
    runs = snapshot.runs;
    if (!runs.length) {
      status.textContent = "No pretraining runs have reported yet.";
      dashboard.hidden = true;
      return;
    }
    status.textContent = `Last run update ${date.format(updated)}`;
    const selected = new URL(location.href).searchParams.get("run") || select.value;
    select.replaceChildren(...runs.map((run) => new Option(`${run.name} · ${runId(run)}`, runId(run))));
    const preferred = runs.findLast((run) => ["Running", "Starting", "Queued"].includes(run.status));
    select.value = runs.some((run) => runId(run) === selected) ? selected : runId(preferred ?? runs.at(-1));
    dashboard.hidden = false;
    renderRun();
  } catch {
    status.textContent = runs.length
      ? "The metrics feed is temporarily unavailable. Showing the last received values."
      : "The metrics feed is temporarily unavailable. This page will retry.";
  }
}

select.addEventListener("change", () => {
  const url = new URL(location.href);
  url.searchParams.set("run", select.value);
  history.replaceState(null, "", url);
  renderRun();
});
window.addEventListener("resize", renderRun);
new MutationObserver(renderRun).observe(document.documentElement, {
  attributes: true, attributeFilter: ["data-theme"],
});
refresh();
window.setInterval(() => {
  if (!document.hidden) refresh();
}, 60_000);
