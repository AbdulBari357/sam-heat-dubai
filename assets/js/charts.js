function chartRow({ label, note, value, mark }) {
  return `
    <div class="chart-row">
      <div>${label}${note ? `<small>${note}</small>` : ""}</div>
      <div class="chart-track">${mark}</div>
      <div class="chart-value">${value}</div>
    </div>`;
}

function barMark(share, isKey) {
  return `<div class="chart-bar${isKey ? " is-key" : ""}" style="width: ${share}%"></div>`;
}

function renderTests(container) {
  container.innerHTML = STATISTICS.tests
    .map(({ name, note, f1, low, high }) =>
      chartRow({
        label: name,
        note,
        value: f1.toFixed(2),
        mark:
          barMark(f1 * 100, name === "RGB") +
          `<div class="chart-range" style="left: ${low * 100}%; width: ${(high - low) * 100}%"></div>`,
      }),
    )
    .join("");
}

function renderExplained(container) {
  container.innerHTML = ["2019", "2025"]
    .flatMap((year) =>
      ["day", "night"].map((period) => {
        const share = Math.round(STATISTICS.explained[year][period] * 100);
        return chartRow({
          label: `${period === "day" ? "Day" : "Night"} ${year}`,
          value: `${share}%`,
          mark: barMark(share, period === "day"),
        });
      }),
    )
    .join("");
}

function renderTemperatures(container, period, low, high) {
  const rows = STATISTICS.surfaces.map((surface) => {
    const temperature = surface[period];
    if (temperature === null) {
      return chartRow({ label: surface.name, note: "Too small at 1 km", value: "–", mark: "" });
    }
    const position = ((temperature - low) / (high - low)) * 100;
    return chartRow({
      label: surface.name,
      value: temperature.toFixed(1),
      mark: `<div class="chart-scale"></div><div class="chart-dot" style="left: ${position}%"></div>`,
    });
  });
  container.innerHTML = `${rows.join("")}<div class="chart-ends"><span>${low} °C</span><span>${high} °C</span></div>`;
}

function renderTransitions(container, measure) {
  container.innerHTML = STATISTICS.transitions
    .map((transition) => {
      const changed = transition.from !== transition.to;
      return chartRow({
        label: changed ? "Open to built-up" : `Stayed ${transition.to === "Built-up" ? "built-up" : "open"}`,
        note: `${transition[`${measure}Km2`]} km²`,
        value: `${Math.round(transition[measure])}%`,
        mark: barMark(transition[measure], changed),
      });
    })
    .join("");
}

function renderPlaces(container) {
  container.innerHTML = STATISTICS.places
    .map(({ name, day, night, hotspot, built }, index) => {
      const cells = [
        ...[...day, ...night].map((temperature) => temperature.toFixed(1)),
        ...[...hotspot, ...built].map((share) => `${share}%`),
      ];
      return `
        <tr>
          <td><button type="button" data-place="${index}">${name}</button></td>
          ${cells.map((cell) => `<td>${cell}</td>`).join("")}
        </tr>`;
    })
    .join("");
}
