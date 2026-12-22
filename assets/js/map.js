const MAX_ZOOM = 8;
const PLACE_ZOOM = 4;
const FONT = '600 13px Archivo, "Segoe UI", sans-serif';

class HeatMap {
  constructor({ container, canvas, swipe, tooltip }) {
    this.container = container;
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.swipe = swipe;
    this.tooltip = tooltip;
    this.view = "change";
    this.reference = "Local";
    this.zoom = 1;
    this.centre = { x: STATISTICS.width * 0.52, y: STATISTICS.height * 0.5 };
    this.overlays = this.createOverlays();
    this.photos = this.loadPhotos();
    this.bindEvents();
    new ResizeObserver(() => this.resize()).observe(container);
    document.fonts.ready.then(() => this.draw());
  }

  get scale() {
    return Math.max(this.width / STATISTICS.width, this.height / STATISTICS.height) * this.zoom;
  }

  get origin() {
    return {
      x: this.width / 2 - this.centre.x * this.scale,
      y: this.height / 2 - this.centre.y * this.scale,
    };
  }

  get changeLayer() {
    return `change${this.reference}`;
  }

  createOverlays() {
    const { width, height, nightWidth, nightHeight } = STATISTICS;
    const classColour = (classes) => (value) => classes[value]?.colour;
    const overlays = {
      changeLocal: this.renderGrid("changeLocal", width, height, classColour(CHANGE_CLASSES)),
      changeCity: this.renderGrid("changeCity", width, height, classColour(CHANGE_CLASSES)),
      outcome: this.renderGrid("outcome", width, height, classColour(OUTCOME_CLASSES)),
    };
    for (const year of [2019, 2025]) {
      overlays[`day${year}`] = this.renderGrid(`day${year}`, width, height, (value) => heatColour("day", value));
      overlays[`night${year}`] = this.renderGrid(`night${year}`, nightWidth, nightHeight, (value) =>
        heatColour("night", value),
      );
      overlays[`surface${year}`] = this.renderGrid(`surface${year}`, width, height, classColour(SURFACE_CLASSES));
    }
    return overlays;
  }

  renderGrid(name, width, height, colourOf) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const image = context.createImageData(width, height);
    GRIDS[name].forEach((value, index) => {
      const colour = colourOf(value);
      if (colour) image.data.set([...colour, 215], index * 4);
    });
    context.putImageData(image, 0, 0);
    return canvas;
  }

  loadPhotos() {
    return Object.fromEntries(
      [2019, 2025].map((year) => {
        const image = new Image();
        image.onload = () => this.draw();
        image.src = `assets/images/landsat-${year}.jpg`;
        return [year, image];
      }),
    );
  }

  bindEvents() {
    this.swipe.addEventListener("input", () => this.draw());
    this.canvas.addEventListener("pointerdown", (event) => this.startDrag(event));
    this.canvas.addEventListener("pointermove", (event) => this.movePointer(event));
    this.canvas.addEventListener("pointerup", () => (this.drag = null));
    this.canvas.addEventListener("pointercancel", () => (this.drag = null));
    this.canvas.addEventListener("pointerleave", () => this.hideTooltip());
    this.canvas.addEventListener("wheel", (event) => this.zoomWithWheel(event), { passive: false });
  }

  startDrag(event) {
    if (event.pointerType === "mouse" || this.zoom > 1) {
      this.drag = { x: event.clientX, y: event.clientY };
      this.canvas.setPointerCapture(event.pointerId);
    }
    this.showTooltip(event.offsetX, event.offsetY);
  }

  movePointer(event) {
    if (!this.drag) {
      this.showTooltip(event.offsetX, event.offsetY);
      return;
    }
    this.centre.x -= (event.clientX - this.drag.x) / this.scale;
    this.centre.y -= (event.clientY - this.drag.y) / this.scale;
    this.drag = { x: event.clientX, y: event.clientY };
    this.hideTooltip();
    this.draw();
  }

  zoomWithWheel(event) {
    if (!event.ctrlKey) return;
    event.preventDefault();
    this.zoomBy(event.deltaY < 0 ? 1.25 : 0.8);
  }

  zoomBy(factor) {
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * factor));
    this.hideTooltip();
    this.draw();
  }

  show(view) {
    this.view = view;
    this.swipe.hidden = !VIEWS[view].years;
    this.hideTooltip();
    this.draw();
  }

  compareWith(reference) {
    this.reference = reference;
    this.hideTooltip();
    this.draw();
  }

  goTo(place) {
    this.selected = place;
    this.zoom = place ? PLACE_ZOOM : 1;
    this.centre = place
      ? { x: place.x, y: place.y }
      : { x: STATISTICS.width * 0.52, y: STATISTICS.height * 0.5 };
    this.draw();
    if (place) {
      this.showTooltip(place.x * this.scale + this.origin.x, place.y * this.scale + this.origin.y);
    } else {
      this.hideTooltip();
    }
  }

  resize() {
    this.width = this.container.clientWidth;
    this.height = this.container.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = this.width * ratio;
    this.canvas.height = this.height * ratio;
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.hideTooltip();
    this.draw();
  }

  limitCentre() {
    const halfWidth = this.width / 2 / this.scale;
    const halfHeight = this.height / 2 / this.scale;
    const limit = (value, half, size) => Math.min(size - half, Math.max(half, value));
    this.centre.x = limit(this.centre.x, halfWidth, STATISTICS.width);
    this.centre.y = limit(this.centre.y, halfHeight, STATISTICS.height);
  }

  draw() {
    if (!this.width) return;
    this.limitCentre();
    this.container.classList.toggle("is-zoomed", this.zoom > 1);
    this.context.clearRect(0, 0, this.width, this.height);
    if (VIEWS[this.view].years) {
      this.drawComparison();
    } else {
      this.drawLayer(2025, this.view === "change" ? this.changeLayer : this.view);
    }
    this.drawGraticule();
    this.drawPlaces();
    this.drawScaleBar();
    if (VIEWS[this.view].years) this.drawDivider();
  }

  get dividerX() {
    return 20 + (this.width - 40) * (this.swipe.value / 100);
  }

  drawComparison() {
    const layer = (year) => (this.view === "photo" ? null : `${this.view}${year}`);
    this.drawLayer(2019, layer(2019));
    this.context.save();
    this.context.beginPath();
    this.context.rect(this.dividerX, 0, this.width, this.height);
    this.context.clip();
    this.drawLayer(2025, layer(2025));
    this.context.restore();
  }

  drawLayer(year, name) {
    const { context, origin, scale } = this;
    const photo = this.photos[year];
    context.imageSmoothingEnabled = true;
    if (photo.complete && photo.naturalWidth) {
      context.drawImage(photo, origin.x, origin.y, STATISTICS.width * scale, STATISTICS.height * scale);
    }
    if (!name) return;
    context.globalCompositeOperation = "saturation";
    context.fillStyle = "#808080";
    context.fillRect(0, 0, this.width, this.height);
    context.globalCompositeOperation = "source-over";
    context.fillStyle = "rgb(11 18 32 / 0.4)";
    context.fillRect(0, 0, this.width, this.height);
    const overlay = this.overlays[name];
    const cell = scale * (name.startsWith("night") ? NIGHT_RATIO : 1);
    context.imageSmoothingEnabled = false;
    context.drawImage(overlay, origin.x, origin.y, overlay.width * cell, overlay.height * cell);
  }

  drawGraticule() {
    const { context, origin, scale } = this;
    const toScreen = ([x, y]) => [x * scale + origin.x, y * scale + origin.y];
    context.font = '400 12px Archivo, "Segoe UI", sans-serif';
    const drawLine = (start, end) => {
      context.strokeStyle = "rgb(255 255 255 / 0.28)";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(...start);
      context.lineTo(...end);
      context.stroke();
    };
    for (const { label, line } of STATISTICS.graticule.meridians) {
      const [start, end] = line.map(toScreen);
      drawLine(start, end);
      const x = start[0] + ((end[0] - start[0]) * (18 - start[1])) / (end[1] - start[1]);
      if (x < this.width - 130) this.drawLabel(label, x + 6, 20);
    }
    for (const { label, line } of STATISTICS.graticule.parallels) {
      const [start, end] = line.map(toScreen);
      drawLine(start, end);
      const y = start[1] + ((end[1] - start[1]) * (12 - start[0])) / (end[0] - start[0]);
      if (y > 40 && y < this.height - 50) this.drawLabel(label, 12, y - 6);
    }
  }

  drawPlaces() {
    const { context, origin, scale } = this;
    const occupied = [];
    context.font = FONT;
    for (const place of STATISTICS.places) {
      const x = place.x * scale + origin.x;
      const y = place.y * scale + origin.y;
      const textWidth = context.measureText(place.name).width;
      const left = x + textWidth + 20 > this.width ? x - textWidth - 10 : x + 10;
      const box = { left, right: left + textWidth, top: y - 9, bottom: y + 9 };
      const overlaps = occupied.some(
        (other) =>
          box.left < other.right + 6 &&
          box.right + 6 > other.left &&
          box.top < other.bottom &&
          box.bottom > other.top,
      );
      if (overlaps || x < 0 || y < 0 || x > this.width || y > this.height) continue;
      occupied.push(box);
      context.fillStyle = "#ffffff";
      context.strokeStyle = "rgb(11 18 32 / 0.85)";
      context.lineWidth = 3;
      context.beginPath();
      context.arc(x, y, place === this.selected ? 6 : 3.5, 0, Math.PI * 2);
      context.stroke();
      context.fill();
      this.drawLabel(place.name, left, y + 4.5);
    }
  }

  drawLabel(text, x, y) {
    this.context.lineJoin = "round";
    this.context.lineWidth = 3;
    this.context.strokeStyle = "rgb(11 18 32 / 0.85)";
    this.context.fillStyle = "#ffffff";
    this.context.strokeText(text, x, y);
    this.context.fillText(text, x, y);
  }

  drawScaleBar() {
    const cellsPerKm = 1000 / 90;
    const kilometres = [10, 5, 2, 1].find((length) => length * cellsPerKm * this.scale < 160) ?? 1;
    const length = kilometres * cellsPerKm * this.scale;
    const right = this.width - 20;
    const y = this.height - 20;
    this.context.fillStyle = "#ffffff";
    this.context.fillRect(right - length, y, length, 3);
    this.context.font = FONT;
    this.drawLabel(`${kilometres} km`, right - length, y - 8);
  }

  drawDivider() {
    const x = this.dividerX;
    const [before, after] = VIEWS[this.view].years;
    this.context.fillStyle = "#ffffff";
    this.context.fillRect(x - 1, 0, 2, this.height);
    this.context.font = '700 17px Archivo, "Segoe UI", sans-serif';
    const beforeWidth = this.context.measureText(before).width;
    if (x > beforeWidth + 20) this.drawLabel(before, x - beforeWidth - 12, 48);
    if (x < this.width - beforeWidth - 20) this.drawLabel(after, x + 12, 48);
  }

  showTooltip(x, y) {
    const column = Math.floor((x - this.origin.x) / this.scale);
    const row = Math.floor((y - this.origin.y) / this.scale);
    const index = row * STATISTICS.width + column;
    if (GRIDS.day2025[index] === undefined || GRIDS.day2025[index] === NO_DATA) {
      this.hideTooltip();
      return;
    }
    this.tooltip.innerHTML = this.describeCell(row, column, index);
    this.tooltip.hidden = false;
    const { offsetWidth, offsetHeight } = this.tooltip;
    const left = Math.max(8, Math.min(x + 16, this.width - offsetWidth - 8));
    const top = y + offsetHeight + 24 > this.height ? Math.max(8, y - offsetHeight - 16) : y + 16;
    this.tooltip.style.transform = `translate(${left}px, ${top}px)`;
  }

  describeCell(row, column, index) {
    const nightColumn = Math.floor(column / NIGHT_RATIO);
    const nightIndex =
      nightColumn < STATISTICS.nightWidth
        ? Math.floor(row / NIGHT_RATIO) * STATISTICS.nightWidth + nightColumn
        : -1;
    const temperature = (period, year, position) => {
      const value = decodeTemperature(period, GRIDS[`${period}${year}`][position]);
      return value === null ? "No data" : `${value.toFixed(1)} °C`;
    };
    const rows = [
      ["Day 2019", temperature("day", 2019, index)],
      ["Day 2025", temperature("day", 2025, index)],
      ["Night 2019", temperature("night", 2019, nightIndex)],
      ["Night 2025", temperature("night", 2025, nightIndex)],
      this.view === "outcome"
        ? ["Prediction", OUTCOME_CLASSES[GRIDS.outcome[index]].name]
        : ["Hotspot", CHANGE_CLASSES[GRIDS[this.changeLayer][index]].name],
    ];
    const title = SURFACE_CLASSES[GRIDS.surface2025[index]]?.name ?? "Mixed surface";
    return (
      `<strong>${title}</strong>` +
      rows.map(([label, value]) => `<div><span>${label}</span><span>${value}</span></div>`).join("")
    );
  }

  hideTooltip() {
    this.tooltip.hidden = true;
  }
}
