const NO_DATA = 255;
const CELL_KM2 = 0.0081;
const NIGHT_RATIO = 11;

const COLOURS = {
  blue: [51, 140, 237],
  orange: [244, 114, 48],
  teal: [0, 184, 148],
};

const HEAT_RAMP = [
  [255, 244, 214],
  [254, 217, 150],
  [253, 174, 97],
  [240, 112, 50],
  [200, 50, 20],
  [110, 10, 20],
];

const TEMPERATURE = {
  day: { offset: 30, step: 0.15, low: 42, high: 60 },
  night: { offset: 20, step: 0.1, low: 27, high: 34 },
};

const CHANGE_CLASSES = [
  { name: "No hotspot" },
  { name: "Faded", colour: COLOURS.blue },
  { name: "New", colour: COLOURS.orange },
  { name: "Both years", colour: COLOURS.teal },
];

const OUTCOME_CLASSES = [
  { name: "No hotspot" },
  { name: "Missed", colour: COLOURS.blue },
  { name: "False alarm", colour: COLOURS.orange },
  { name: "Found", colour: COLOURS.teal },
];

const SURFACE_CLASSES = [
  { name: "Water" },
  { name: "Built-up", colour: COLOURS.blue },
  { name: "Green space", colour: COLOURS.teal },
  { name: "Open ground", colour: COLOURS.orange },
];

const VIEWS = {
  change: {
    label: "Hotspot change",
    classes: CHANGE_CLASSES,
    order: [2, 3, 1],
  },
  day: {
    label: "Day temperature",
    years: ["2019", "2025"],
    description: "Ground and roof temperature at about 10:45 am, not air temperature.",
  },
  night: {
    label: "Night temperature",
    years: ["2019", "2025"],
    description: "At about 2:30 am the built-up area holds its heat while the desert cools.",
  },
  surface: {
    label: "Land surface",
    years: ["2019", "2023"],
    classes: SURFACE_CLASSES,
    order: [3, 1, 2],
    description: "Open ground gave way to new districts between the two maps.",
  },
  outcome: {
    label: "RGB prediction",
    classes: OUTCOME_CLASSES,
    order: [3, 1, 2],
    description: "What a colour-only model found in areas it had not seen, summer 2025.",
  },
  photo: {
    label: "Satellite image",
    years: ["2019", "2025"],
    description: "Landsat 8 summer composite at 30 m, the input to the model.",
  },
};

const GRIDS = Object.fromEntries(
  Object.entries(LAYERS).map(([name, encoded]) => [
    name,
    Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)),
  ]),
);

function toCss(colour) {
  return `rgb(${colour.map(Math.round).join(" ")})`;
}

function decodeTemperature(period, value) {
  const { offset, step } = TEMPERATURE[period];
  return value === undefined || value === NO_DATA ? null : offset + value * step;
}

function heatColour(period, value) {
  const temperature = decodeTemperature(period, value);
  if (temperature === null) return null;
  const { low, high } = TEMPERATURE[period];
  const position = Math.min(1, Math.max(0, (temperature - low) / (high - low))) * (HEAT_RAMP.length - 1);
  const index = Math.min(HEAT_RAMP.length - 2, Math.floor(position));
  return HEAT_RAMP[index].map(
    (channel, i) => channel + (HEAT_RAMP[index + 1][i] - channel) * (position - index),
  );
}

function measureClasses(grid) {
  const counts = [0, 0, 0, 0];
  grid.forEach((value) => {
    if (value < counts.length) counts[value] += 1;
  });
  return counts.map((count) => Math.round(count * CELL_KM2));
}
