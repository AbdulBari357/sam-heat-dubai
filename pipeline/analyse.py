import base64
import json
import sys
import warnings
from pathlib import Path

import numpy as np
from PIL import Image
from rasterio.warp import transform as project
from scipy.ndimage import uniform_filter
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestRegressor
from sklearn.metrics import cohen_kappa_score, f1_score, jaccard_score, r2_score
from sklearn.model_selection import GroupKFold, KFold

from config import CRS, DAY, FINE, LAND_COVER_YEARS, LANDSAT_DATES, LEFT, MARGIN, NIGHT, PLACES, TOP, YEARS

RGB = ("red", "green", "blue")
INFRARED = ("nir08", "swir16")
WATER, BUILT, GREEN, OPEN = range(4)
SURFACES = {BUILT: "Built-up", OPEN: "Open ground"}
NO_DATA = 255

CLOUD_BITS = 0b11111
NEIGHBOURHOOD = 5
SURROUNDINGS = 33
HOTSPOT_Z = 2.576
GREEN_NDVI = 0.25
CELL_KM2 = (DAY / 1000) ** 2
NIGHT_RATIO = NIGHT // DAY

warnings.filterwarnings("ignore", category=RuntimeWarning)


def block_mean(values, size):
    rows, columns = values.shape[0] // size, values.shape[1] // size
    blocks = values[: rows * size, : columns * size].reshape(rows, size, columns, size)
    return np.nanmean(blocks.swapaxes(1, 2).reshape(rows, columns, size * size), axis=2)


def ratio(first, second):
    return (first - second) / (first + second)


def to_night_grid(values, land):
    return block_mean(np.where(land, values, np.nan), NIGHT_RATIO)


def load_summer(cache, year):
    temperatures, bands = [], {band: [] for band in RGB + INFRARED}
    for date in LANDSAT_DATES:
        scene = np.load(cache / f"landsat_{year}-{date}.npz")
        cloudy = (scene["qa_pixel"] & CLOUD_BITS) > 0
        thermal = scene["lwir11"]
        temperatures.append(
            np.where(cloudy | (thermal == 0), np.nan, thermal * 0.00341802 + 149.0 - 273.15)
        )
        for band, stack in bands.items():
            values = scene[band]
            stack.append(np.where(cloudy | (values == 0), np.nan, values * 2.75e-5 - 0.2))
    observed = np.isfinite(temperatures).sum(axis=0)
    temperature = np.where(observed >= 3, np.nanmedian(temperatures, axis=0), np.nan)
    return temperature, {band: np.nanmedian(stack, axis=0) for band, stack in bands.items()}


def load_photo(cache, year):
    stacks = {band: [] for band in RGB}
    for date in LANDSAT_DATES:
        scene = np.load(cache / f"photo_{year}-{date}.npz")
        cloudy = (scene["qa_pixel"] & CLOUD_BITS) > 0
        for band, stack in stacks.items():
            values = scene[band]
            stack.append(np.where(cloudy | (values == 0), np.nan, values * 2.75e-5 - 0.2).astype("float32"))
    return {band: np.nanmedian(stack, axis=0) for band, stack in stacks.items()}


def load_night(cache, year):
    west, east = (np.load(cache / f"night_{year}_{index}.npz")["night"] for index in range(2))
    temperature = np.where(west > 0, west, east) * 0.02 - 273.15
    temperature[temperature < -200] = np.nan
    return np.nanmedian(temperature, axis=0)


def load_land_cover(cache, year):
    source = np.load(cache / f"land_cover_{year}.npz")["classes"]
    groups = {WATER: (1,), BUILT: (7,), GREEN: (2, 4, 5), OPEN: (8, 11)}
    return np.stack(
        [block_mean(np.isin(source, codes).astype(float), DAY // FINE) for codes in groups.values()]
    )


def local_mean(values, land, size):
    count = uniform_filter(land.astype(float), size, mode="constant")
    total = uniform_filter(np.where(land, values, 0.0), size, mode="constant")
    return np.where(land, total / np.maximum(count, 1e-9), np.nan)


def find_hotspots(values, land):
    sample = values[land]
    area = NEIGHBOURHOOD**2
    count = uniform_filter(land.astype(float), NEIGHBOURHOOD, mode="constant") * area
    total = uniform_filter(np.where(land, values, 0.0), NEIGHBOURHOOD, mode="constant") * area
    spread = sample.std() * np.sqrt((sample.size * count - count**2) / (sample.size - 1))
    return land & ((total - sample.mean() * count) / spread > HOTSPOT_Z)


def classify_change(hotspots, land):
    before, after = (hotspots[year] for year in YEARS)
    return np.where(land, before + 2 * after, NO_DATA).astype("uint8")


def build_features(bands, names, land):
    coarse = {name: block_mean(values, DAY // FINE) for name, values in bands.items()}
    layers = [coarse[name] for name in names]
    if "nir08" in names:
        layers += [ratio(coarse["nir08"], coarse["red"]), ratio(coarse["swir16"], coarse["nir08"])]
    else:
        layers += [coarse["red"] / coarse["blue"], coarse["green"] / coarse["red"]]
    features = []
    for layer in layers:
        layer = np.where(np.isfinite(layer), layer, 0)
        features += [
            layer,
            local_mean(layer, land, NEIGHBOURHOOD),
            layer - local_mean(layer, land, SURROUNDINGS),
        ]
    brightness = bands["red"] + bands["green"] + bands["blue"]
    size = DAY // FINE
    variance = block_mean(brightness**2, size) - block_mean(brightness, size) ** 2
    features.append(np.sqrt(np.maximum(variance, 0)))
    return np.stack(features, axis=-1)


def predict_hotspots(train_x, test_x, train_y, folds):
    predicted = np.zeros(len(train_y), int)
    for train, test in folds:
        model = HistGradientBoostingClassifier(
            max_iter=120, max_leaf_nodes=31, min_samples_leaf=60, random_state=0
        ).fit(train_x[train], train_y[train])
        cutoff = np.quantile(model.predict_proba(train_x[train])[:, 1], 1 - train_y[train].mean())
        predicted[test] = model.predict_proba(test_x[test])[:, 1] >= cutoff
    return predicted


def score(name, note, actual, predicted, folds):
    by_fold = [f1_score(actual[test], predicted[test]) for _, test in folds]
    return {
        "name": name,
        "note": note,
        "f1": round(f1_score(actual, predicted), 3),
        "iou": round(jaccard_score(actual, predicted), 3),
        "kappa": round(cohen_kappa_score(actual, predicted), 3),
        "low": round(min(by_fold), 3),
        "high": round(max(by_fold), 3),
    }


def run_hotspot_tests(bands, hotspots, land, blocks):
    before, after = YEARS
    rgb = {year: build_features(bands[year], RGB, land)[land] for year in YEARS}
    infrared = build_features(bands[after], RGB + INFRARED, land)[land]
    position = np.argwhere(land).astype(float)
    actual = {year: hotspots[year][land].astype(int) for year in YEARS}
    target = actual[after]
    held_out = list(GroupKFold(5).split(target, groups=blocks[land]))
    shuffled = list(KFold(5, shuffle=True, random_state=0).split(target))
    chance = (np.random.default_rng(0).random(target.size) < target.mean()).astype(int)
    from_colour = predict_hotspots(rgb[after], rgb[after], target, held_out)
    runs = (
        ("Chance", "Same share of hotspots, placed at random", chance),
        ("Location", "Map position only", predict_hotspots(position, position, target, held_out)),
        ("RGB", "Red, green and blue", from_colour),
        ("RGB and infrared", "Adds NDVI and NDBI", predict_hotspots(infrared, infrared, target, held_out)),
        ("RGB across years", "Trained on 2019, tested on 2025", predict_hotspots(rgb[before], rgb[after], actual[before], held_out)),
        ("RGB, random split", "Inflated by neighbouring cells", predict_hotspots(rgb[after], rgb[after], target, shuffled)),
    )
    tests = [score(name, note, target, predicted, held_out) for name, note, predicted in runs]
    outcome = np.full(land.shape, NO_DATA, "uint8")
    outcome[land] = target + 2 * from_colour
    return tests, outcome


def explain_temperature(bands, day, night, land, land_night, blocks):
    explained = {}
    for year in YEARS:
        features = build_features(bands[year], RGB, land)
        coarse = np.stack(
            [to_night_grid(features[..., index], land) for index in range(features.shape[-1])], axis=-1
        )[land_night]
        explained[year] = {}
        for period, temperature in (("day", day[year]), ("night", night[year])):
            target = temperature[land_night]
            predicted = np.zeros(target.size)
            for train, test in GroupKFold(5).split(coarse, groups=blocks[land_night]):
                model = RandomForestRegressor(300, min_samples_leaf=3, random_state=0, n_jobs=4)
                predicted[test] = model.fit(coarse[train], target[train]).predict(coarse[test])
            explained[year][period] = round(r2_score(target, predicted), 2)
    return explained


def summarise_transitions(shares, hotspots, land):
    before, after = (hotspots[year] for year in YEARS)
    first, last = (shares[year] for year in LAND_COVER_YEARS)
    transitions = []
    for start, end in ((OPEN, OPEN), (OPEN, BUILT), (BUILT, BUILT)):
        cells = land & (first[start] > 0.8) & (last[end] > 0.8)
        hot, other = cells & before, cells & ~before
        transitions.append(
            {
                "from": SURFACES[start],
                "to": SURFACES[end],
                "faded": round(100 * float((~after)[hot].mean()), 1),
                "fadedKm2": round(hot.sum() * CELL_KM2),
                "emerged": round(100 * float(after[other].mean()), 1),
                "emergedKm2": round(other.sum() * CELL_KM2),
            }
        )
    return transitions


def summarise_surfaces(shares, ndvi, day, night, land, land_night):
    first, last = (shares[year] for year in LAND_COVER_YEARS)
    green = land & (ndvi[YEARS[0]] > GREEN_NDVI) & (ndvi[YEARS[1]] > GREEN_NDVI)
    groups = {
        SURFACES[code]: land & (first[code] > 0.8) & (last[code] > 0.8) & ~green
        for code in (OPEN, BUILT)
    }
    groups["Green space"] = green
    latest = YEARS[-1]
    surfaces = []
    for name, cells in groups.items():
        coarse = land_night & (block_mean(cells.astype(float), NIGHT_RATIO) > 0.6)
        surfaces.append(
            {
                "name": name,
                "day": round(float(np.median(day[latest][cells])), 1),
                "night": round(float(np.median(night[latest][coarse])), 1) if coarse.sum() >= 10 else None,
            }
        )
    return surfaces


def compare_development(shares, day, night, land, land_night, blocks):
    first, last = (shares[year] for year in LAND_COVER_YEARS)
    gain = to_night_grid(last[BUILT] - first[BUILT], land)
    initially_open = to_night_grid(first[OPEN], land)
    developed = land_night & (gain > 0.25) & (initially_open > 0.5)
    unchanged = land_night & (np.abs(gain) < 0.05) & (initially_open > 0.8)
    random = np.random.default_rng(1)
    names = np.unique(blocks[developed | unchanged])

    def difference(change):
        members = {
            name: (change[developed & (blocks == name)], change[unchanged & (blocks == name)])
            for name in names
        }
        samples = []
        for _ in range(2000):
            picked = random.choice(names, names.size)
            groups = [np.concatenate([members[name][side] for name in picked]) for side in (0, 1)]
            if all(group.size for group in groups):
                samples.append(np.median(groups[0]) - np.median(groups[1]))
        return {
            "value": round(float(np.median(change[developed]) - np.median(change[unchanged])), 2),
            "range": np.percentile(samples, [2.5, 97.5]).round(2).tolist(),
        }

    before, after = YEARS
    return {
        "developed": int(developed.sum()),
        "unchanged": int(unchanged.sum()),
        "day": difference(day[after] - day[before]),
        "night": difference(night[after] - night[before]),
    }


def summarise_places(shares, hotspots, day, night, land, land_night):
    rows, columns = np.indices(land.shape) + 0.5
    night_rows, night_columns = np.indices(land_night.shape) + 0.5
    latitudes, longitudes = zip(*PLACES.values())
    eastings, northings = project("EPSG:4326", CRS, longitudes, latitudes)
    places = []
    for name, easting, northing in zip(PLACES, eastings, northings):
        x, y = (easting - LEFT) / DAY, (TOP - northing) / DAY
        nearby = land & ((rows - y) ** 2 + (columns - x) ** 2 <= (1000 / DAY) ** 2)
        distance = (night_rows - y / NIGHT_RATIO) ** 2 + (night_columns - x / NIGHT_RATIO) ** 2
        nearest = np.unravel_index(np.where(land_night, distance, np.inf).argmin(), land_night.shape)
        places.append(
            {
                "name": name,
                "x": round(x, 1),
                "y": round(y, 1),
                "day": [round(float(day[year][nearby].mean()), 1) for year in YEARS],
                "night": [round(float(night[year][nearest]), 1) for year in YEARS],
                "hotspot": [round(100 * float(hotspots[year][nearby].mean())) for year in YEARS],
                "built": [round(100 * float(shares[year][BUILT][nearby].mean())) for year in LAND_COVER_YEARS],
            }
        )
    return places


def build_graticule():
    def line(longitudes, latitudes):
        eastings, northings = project("EPSG:4326", CRS, longitudes, latitudes)
        return [[round((e - LEFT) / DAY, 1), round((TOP - n) / DAY, 1)] for e, n in zip(eastings, northings)]

    meridians = [55.1, 55.2, 55.3, 55.4]
    parallels = [25.0, 25.1, 25.2, 25.3]
    return {
        "meridians": [{"label": f"{value:.1f}°E", "line": line([value] * 2, [25.4, 24.9])} for value in meridians],
        "parallels": [{"label": f"{value:.1f}°N", "line": line([55.0, 55.5], [value] * 2)} for value in parallels],
    }


def encode_temperature(values, low, step):
    scaled = np.clip(np.round((values - low) / step), 0, NO_DATA - 1)
    return np.where(np.isfinite(values), scaled, NO_DATA).astype("uint8")


def encode_surface(share, ndvi, land):
    surface = share.argmax(axis=0)
    surface[surface == GREEN] = OPEN
    surface[land & (ndvi > GREEN_NDVI)] = GREEN
    return np.where(land | (surface == WATER), surface, NO_DATA).astype("uint8")


def save_photo(bands, path):
    channels = [np.clip(np.nan_to_num(bands[band]) / 0.42, 0, 1) ** (1 / 1.5) for band in RGB]
    Image.fromarray((np.stack(channels, axis=-1) * 255).astype("uint8")).save(path, quality=82)


def main():
    cache, site = Path(sys.argv[1]), Path(sys.argv[2])
    summers = {year: load_summer(cache, year) for year in YEARS}
    bands = {year: summer[1] for year, summer in summers.items()}
    day = {year: block_mean(summer[0], DAY // FINE) for year, summer in summers.items()}
    night = {year: load_night(cache, year) for year in YEARS}
    shares = {year: load_land_cover(cache, year) for year in LAND_COVER_YEARS}
    ndvi = {year: block_mean(ratio(bands[year]["nir08"], bands[year]["red"]), DAY // FINE) for year in YEARS}

    dry = np.all([share[WATER] < 0.05 for share in shares.values()], axis=0)
    land = dry & np.all([np.isfinite(day[year]) for year in YEARS], axis=0)
    land_night = (block_mean(land.astype(float), NIGHT_RATIO) > 0.8) & np.all(
        [np.isfinite(night[year]) for year in YEARS], axis=0
    )
    day_coarse = {year: to_night_grid(day[year], land) for year in YEARS}

    rows, columns = np.indices(land.shape) // 55
    blocks = rows * 100 + columns
    rows, columns = np.indices(land_night.shape) // 5
    blocks_night = rows * 100 + columns

    against_city = {year: find_hotspots(day[year], land) for year in YEARS}
    against_local = {
        year: find_hotspots(day[year] - local_mean(day[year], land, SURROUNDINGS), land) for year in YEARS
    }
    tests, outcome = run_hotspot_tests(bands, against_local, land, blocks)

    before, after = YEARS
    open_ground = shares[LAND_COVER_YEARS[-1]].argmax(axis=0) == OPEN
    statistics = {
        "width": land.shape[1],
        "height": land.shape[0],
        "margin": MARGIN // DAY,
        "nightWidth": land_night.shape[1],
        "nightHeight": land_night.shape[0],
        "cityChange": {
            "day": round(float(np.median((day[after] - day[before])[land])), 2),
            "night": round(float(np.median((night[after] - night[before])[land_night])), 2),
        },
        "openShare": {
            "city": round(100 * float(open_ground[against_city[after]].mean())),
            "local": round(100 * float(open_ground[against_local[after]].mean())),
        },
        "development": compare_development(shares, day_coarse, night, land, land_night, blocks_night),
        "surfaces": summarise_surfaces(shares, ndvi, day, night, land, land_night),
        "transitions": summarise_transitions(shares, against_local, land),
        "tests": tests,
        "explained": explain_temperature(bands, day_coarse, night, land, land_night, blocks_night),
        "places": summarise_places(shares, against_local, day, night, land, land_night),
        "graticule": build_graticule(),
    }

    layers = {
        "changeLocal": classify_change(against_local, land),
        "changeCity": classify_change(against_city, land),
        "outcome": outcome,
    }
    for year, cover_year in zip(YEARS, LAND_COVER_YEARS):
        layers[f"day{year}"] = encode_temperature(np.where(land, day[year], np.nan), 30, 0.15)
        layers[f"night{year}"] = encode_temperature(np.where(land_night, night[year], np.nan), 20, 0.1)
        layers[f"surface{year}"] = encode_surface(shares[cover_year], ndvi[year], land)
        save_photo(load_photo(cache, year), site / "assets" / "images" / f"landsat-{year}.jpg")

    encoded = {name: base64.b64encode(layer.tobytes()).decode() for name, layer in layers.items()}
    (site / "data" / "dashboard.js").write_text(
        f"const STATISTICS = {json.dumps(statistics, ensure_ascii=False, indent=2)};\n\n"
        f"const LAYERS = {json.dumps(encoded, indent=2)};\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
