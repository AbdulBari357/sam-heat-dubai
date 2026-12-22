const byId = (id) => document.getElementById(id);

const map = new HeatMap({
  container: byId("map"),
  canvas: byId("map-canvas"),
  swipe: byId("swipe"),
  tooltip: byId("tooltip"),
});

function markPressed(container, attribute, value) {
  for (const button of container.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", button.dataset[attribute] === value);
  }
}

function describeLayer() {
  if (map.view !== "change") return VIEWS[map.view].description;
  return map.reference === "Local"
    ? "Daytime hotspots compared with the 3 km around them."
    : `Daytime hotspots compared with all of Dubai. ${STATISTICS.openShare.city}% are open ground.`;
}

function renderLegend() {
  const { classes, order } = VIEWS[map.view];
  const range = TEMPERATURE[map.view];
  if (range) {
    return `
      <div class="legend-ramp" style="background: linear-gradient(90deg, ${HEAT_RAMP.map(toCss).join(", ")})"></div>
      <div class="legend-ends"><span>${range.low} °C or less</span><span>${range.high} °C or more</span></div>`;
  }
  if (!classes) return "";
  const grid = { change: map.changeLayer, outcome: "outcome" }[map.view];
  const areas = grid && measureClasses(GRIDS[grid]);
  return order
    .map(
      (index) => `
        <div class="legend-row">
          <i style="background: ${toCss(classes[index].colour)}"></i>
          <span>${classes[index].name}</span>
          <span>${areas ? `${areas[index]} km²` : ""}</span>
        </div>`,
    )
    .join("");
}

function updatePanel() {
  markPressed(byId("layers"), "view", map.view);
  markPressed(byId("reference"), "reference", map.reference);
  byId("reference").hidden = map.view !== "change";
  byId("layer-description").textContent = describeLayer();
  byId("legend").innerHTML = renderLegend();
}

function selectPlace(index) {
  byId("place-select").value = index;
  map.goTo(STATISTICS.places[index]);
}

function writeFindings() {
  const { development, cityChange } = STATISTICS;
  const [largest, smallest] = development.day.range.map((value) => Math.abs(value).toFixed(1));
  byId("development").textContent =
    `Open ground that was built on warmed ${Math.abs(development.day.value).toFixed(1)} °C less by day than open ground ` +
    `left alone (95% range ${smallest} to ${largest} °C). At night there was no clear difference.`;
  byId("weather").textContent =
    `On these dates, 2025 days were ${cityChange.day.toFixed(1)} °C warmer and nights ` +
    `${Math.abs(cityChange.night).toFixed(1)} °C cooler than 2019. Two summers do not make a trend, and the links shown are not causes.`;
}

byId("layers").innerHTML = Object.entries(VIEWS)
  .map(([view, { label }]) => `<button type="button" data-view="${view}">${label}</button>`)
  .join("");

byId("place-select").innerHTML =
  '<option value="">Whole city</option>' +
  STATISTICS.places.map(({ name }, index) => `<option value="${index}">${name}</option>`).join("");

byId("layers").addEventListener("click", ({ target }) => {
  if (!target.dataset.view) return;
  map.show(target.dataset.view);
  updatePanel();
});

byId("reference").addEventListener("click", ({ target }) => {
  if (!target.dataset.reference) return;
  map.compareWith(target.dataset.reference);
  updatePanel();
});

byId("place-select").addEventListener("change", ({ target }) => selectPlace(target.value));
byId("zoom-in").addEventListener("click", () => map.zoomBy(1.6));
byId("zoom-out").addEventListener("click", () => map.zoomBy(1 / 1.6));

byId("places-table").addEventListener("click", ({ target }) => {
  if (!target.dataset.place) return;
  selectPlace(target.dataset.place);
  byId("map").scrollIntoView();
});

renderTests(byId("chart-tests"));
renderExplained(byId("chart-explained"));
renderTemperatures(byId("chart-day"), "day", 46, 60);
renderTemperatures(byId("chart-night"), "night", 27, 33);
renderTransitions(byId("chart-faded"), "faded");
renderTransitions(byId("chart-emerged"), "emerged");
renderPlaces(byId("places-table"));
writeFindings();
map.show("change");
updatePanel();
