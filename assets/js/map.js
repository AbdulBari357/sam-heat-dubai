const MAX_ZOOM = 14;
const PLACE_ZOOM = 5;
const BUTTON_ZOOM = 1.6;
const CITY_CENTRE = { x: STATISTICS.width / 2, y: STATISTICS.height / 2 };
const FONT = '600 13px Archivo, "Segoe UI", sans-serif';

class HeatMap {
  constructor({ container, canvas, swipe, tooltip, zoomIn, zoomOut }) {
    this.container = container;
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.swipe = swipe;
    this.tooltip = tooltip;
    this.zoomIn = zoomIn;
    this.zoomOut = zoomOut;
    this.pointers = new Map();
    this.view = "change";
    this.reference = "Local";
    this.zoom = 1;
    this.centre = { ...CITY_CENTRE };
    this.overlays = this.createOverlays();
    this.photos = this.loadPhotos();
    this.bindEvents();
    new ResizeObserver(() => this.resize()).observe(container);
    document.fonts.ready.then(() => this.draw());
  }

  get fitScale() {
    const { width, height, margin } = STATISTICS;
    const wholeCity = Math.min(this.width / width, this.height / height);
    return Math.max(wholeCity, this.width / (width + 2 * margin));
  }

  get scale() {
    return this.fitScale * this.zoom;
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
    this.zoomIn.addEventListener("click", () => this.zoomBy(BUTTON_ZOOM));
    this.zoomOut.addEventListener("click", () => this.zoomBy(1 / BUTTON_ZOOM));
    this.canvas.addEventListener("pointerdown", (event) => this.pressPointer(event));
    this.canvas.addEventListener("pointermove", (event) => this.movePointer(event));
    this.canvas.addEventListener("pointerup", (event) => this.pointers.delete(event.pointerId));
    this.canvas.addEventListener("pointercancel", (event) => {
      this.pointers.delete(event.pointerId);
      this.hideTooltip();
    });
    this.canvas.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") this.hideTooltip();
    });
    this.canvas.addEventListener("wheel", (event) => this.zoomWithWheel(event), { passive: false });
  }

  pressPointer(event) {
    if (event.button !== 0) return;
    this.pointers.set(event.pointerId, { x: event.offsetX, y: event.offsetY });
    this.canvas.setPointerCapture(event.pointerId);
    this.showTooltip(event.offsetX, event.offsetY);
  }

  movePointer(event) {
    const previous = this.pointers.get(event.pointerId);
    const current = { x: event.offsetX, y: event.offsetY };
    if (!previous) {
      this.showTooltip(current.x, current.y);
      return;
    }
    const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, current);
    if (current.x === previous.x && current.y === previous.y) return;
    if (other) {
      const spread = (point) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
      this.zoomBy(spread(current) / spread(previous), (current.x + other.x) / 2, (current.y + other.y) / 2);
    } else {
      this.centre.x -= (current.x - previous.x) / this.scale;
      this.centre.y -= (current.y - previous.y) / this.scale;
      this.hideTooltip();
      this.draw();
    }
  }

  zoomWithWheel(event) {
    const isZoomingOut = event.deltaY > 0;
    const belongsToPage = isZoomingOut ? this.zoom === 1 : window.scrollY > 0;
    if (belongsToPage && !event.ctrlKey) return;
    event.preventDefault();
    const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    const factor = Math.exp(-pixels * (event.ctrlKey ? 0.01 : 0.002));
    this.zoomBy(Math.min(1.5, Math.max(0.67, factor)), event.offsetX, event.offsetY);
  }

  zoomBy(factor, x = this.width / 2, y = this.height / 2) {
    const before = this.scale;
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * factor));
    this.centre.x += (x - this.width / 2) * (1 / before - 1 / this.scale);
    this.centre.y += (y - this.height / 2) * (1 / before - 1 / this.scale);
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
    this.centre = place ? { x: place.x, y: place.y } : { ...CITY_CENTRE };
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
    const { width, height, margin } = STATISTICS;
    const limit = (value, half, low, high) =>
      half * 2 >= high - low ? (low + high) / 2 : Math.min(high - half, Math.max(low + half, value));
    this.centre.x = limit(this.centre.x, this.width / 2 / this.scale, -margin, width + margin);
    this.centre.y = limit(this.centre.y, this.height / 2 / this.scale, 0, height);
  }

  draw() {
    if (!this.width || !this.height) return;
    this.limitCentre();
    this.container.classList.toggle("is-zoomed", this.zoom > 1);
    this.zoomIn.disabled = this.zoom === MAX_ZOOM;
    this.zoomOut.disabled = this.zoom === 1;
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
    const { width, height, margin } = STATISTICS;
    const photo = this.photos[year];
    const area = [origin.x - margin * scale, origin.y, (width + 2 * margin) * scale, height * scale];
    context.imageSmoothingEnabled = true;
    if (photo.complete && photo.naturalWidth) context.drawImage(photo, ...area);
    if (!name) return;
    context.globalCompositeOperation = "saturation";
    context.fillStyle = "#808080";
    context.fillRect(...area);
    context.globalCompositeOperation = "source-over";
    context.fillStyle = "rgb(11 18 32 / 0.4)";
    context.fillRect(...area);
    const overlay = this.overlays[name];
    const cell = scale * (name.startsWith("night") ? NIGHT_RATIO : 1);
    context.imageSmoothingEnabled = false;
    context.drawImage(overlay, origin.x, origin.y, overlay.width * cell, overlay.height * cell);
  }

  drawGraticule() {
    const { context, origin, scale } = this;
    const area = [origin.x, origin.y, STATISTICS.width * scale, STATISTICS.height * scale];
    const left = Math.max(0, origin.x);
    const top = Math.max(0, origin.y);
    const right = Math.min(this.width, origin.x + area[2]);
    const bottom = Math.min(this.height, origin.y + area[3]);
    const toScreen = ([x, y]) => [x * scale + origin.x, y * scale + origin.y];
    const { meridians, parallels } = STATISTICS.graticule;
    const lines = [...meridians, ...parallels].map(({ line }) => line.map(toScreen));
    context.save();
    context.beginPath();
    context.rect(...area);
    context.clip();
    context.strokeStyle = "rgb(255 255 255 / 0.28)";
    context.lineWidth = 1;
    for (const [start, end] of lines) {
      context.beginPath();
      context.moveTo(...start);
      context.lineTo(...end);
      context.stroke();
    }
    context.restore();
    context.strokeStyle = "rgb(255 255 255 / 0.6)";
    context.lineWidth = 1;
    context.strokeRect(...area);
    context.font = '400 12px Archivo, "Segoe UI", sans-serif';
    for (const { label, line } of meridians) {
      const [start, end] = line.map(toScreen);
      const x = start[0] + ((end[0] - start[0]) * (top + 18 - start[1])) / (end[1] - start[1]);
      const isClear = x + 56 < right && (x + 56 < this.width - 60 || top > 110);
      if (x > left && isClear) this.drawLabel(label, x + 6, top + 20);
    }
    for (const { label, line } of parallels) {
      const [start, end] = line.map(toScreen);
      const y = start[1] + ((end[1] - start[1]) * (left + 12 - start[0])) / (end[0] - start[0]);
      if (y > top + 40 && y < bottom - 12) this.drawLabel(label, left + 12, y - 6);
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
    this.context.fillStyle = "rgb(11 18 32 / 0.85)";
    this.context.fillRect(right - length - 1, y - 1, length + 2, 5);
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
    const isInside = column >= 0 && column < STATISTICS.width && row >= 0 && row < STATISTICS.height;
    if (!isInside || GRIDS.day2025[index] === NO_DATA) {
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
