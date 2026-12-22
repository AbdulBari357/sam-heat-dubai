import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject

from config import BOUNDS, CRS, FINE, LAND_COVER_YEARS, LANDSAT_DATES, MARGIN, NIGHT, YEARS, grid

PLANETARY = "https://planetarycomputer.microsoft.com/api"
LANDSAT = "landsat-c2-l2"
LAND_COVER = "io-lulc-annual-v02"
LANDSAT_BANDS = ("lwir11", "qa_pixel", "red", "green", "blue", "nir08", "swir16")
PHOTO_BANDS = ("qa_pixel", "red", "green", "blue")

MODIS = (
    "https://modis.ornl.gov/rst/api/v1/MYD11A2/subset?latitude=25.16&longitude={longitude}"
    "&band=LST_Night_1km&startDate=A{year}161&endDate=A{year}233&kmAboveBelow=20&kmLeftRight=22"
)
MODIS_LONGITUDES = (55.05, 55.275)
SINUSOIDAL = "+proj=sinu +lon_0=0 +x_0=0 +y_0=0 +R=6371007.181 +units=m +no_defs"

os.environ.update(
    GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
    GDAL_HTTP_TIMEOUT="30",
    GDAL_HTTP_MAX_RETRY="3",
    GDAL_HTTP_RETRY_DELAY="1",
)


def retry(action, attempts=5):
    for attempt in range(attempts):
        try:
            return action()
        except Exception:
            if attempt == attempts - 1:
                raise
            time.sleep(1 + attempt)


def request_json(url, body=None):
    data = json.dumps(body).encode() if body else None
    request = urllib.request.Request(url, data, {"Content-Type": "application/json"})
    return retry(lambda: json.load(urllib.request.urlopen(request, timeout=60)))


def search(collection, period, query=None):
    body = {"collections": [collection], "bbox": BOUNDS, "datetime": period, "limit": 100}
    if query:
        body["query"] = query
    return request_json(f"{PLANETARY}/stac/v1/search", body)["features"]


def read_band(url, resampling, margin=0):
    transform, width, height = grid(FINE, margin)

    def read():
        with rasterio.open(url) as source, WarpedVRT(
            source, crs=CRS, transform=transform, width=width, height=height, resampling=resampling
        ) as warped:
            return warped.read(1)

    return retry(read)


def save_landsat(path, item, token, names, margin):
    bands = {
        band: read_band(
            f"{item['assets'][band]['href']}?{token}",
            Resampling.nearest if band == "qa_pixel" else Resampling.bilinear,
            margin,
        )
        for band in names
    }
    np.savez_compressed(path, **bands)


def save_land_cover(path, item, token):
    classes = read_band(f"{item['assets']['data']['href']}?{token}", Resampling.mode)
    np.savez_compressed(path, classes=classes)


def save_night(path, year, longitude):
    response = request_json(MODIS.format(year=year, longitude=longitude))
    rows, columns, cell = response["nrows"], response["ncols"], response["cellsize"]
    origin = from_origin(
        float(response["xllcorner"]), float(response["yllcorner"]) + rows * cell, cell, cell
    )
    transform, width, height = grid(NIGHT)
    composites = []
    for subset in response["subset"]:
        composite = np.zeros((height, width), "float32")
        reproject(
            np.array(subset["data"], "float32").reshape(rows, columns),
            composite,
            src_transform=origin,
            src_crs=SINUSOIDAL,
            dst_transform=transform,
            dst_crs=CRS,
            src_nodata=0,
            dst_nodata=0,
            resampling=Resampling.nearest,
        )
        composites.append(composite)
    np.savez_compressed(path, night=np.array(composites))


def plan(cache):
    tokens = {
        name: request_json(f"{PLANETARY}/sas/v1/token/{name}")["token"]
        for name in (LANDSAT, LAND_COVER)
    }
    tasks = []
    for year in YEARS:
        scenes = search(LANDSAT, f"{year}-06-01/{year}-09-06", {"platform": {"eq": "landsat-8"}})
        for scene in scenes:
            date = scene["properties"]["datetime"][5:10]
            if scene["properties"]["landsat:wrs_row"] == "043" and date in LANDSAT_DATES:
                for name, bands, margin in (("landsat", LANDSAT_BANDS, 0), ("photo", PHOTO_BANDS, MARGIN)):
                    path = cache / f"{name}_{year}-{date}.npz"
                    tasks.append((save_landsat, path, scene, tokens[LANDSAT], bands, margin))
        for index, longitude in enumerate(MODIS_LONGITUDES):
            tasks.append((save_night, cache / f"night_{year}_{index}.npz", year, longitude))
    for item in search(LAND_COVER, "2019-01-01/2023-12-31"):
        year = int(item["id"][-4:])
        if year in LAND_COVER_YEARS:
            tasks.append((save_land_cover, cache / f"land_cover_{year}.npz", item, tokens[LAND_COVER]))
    return [task for task in tasks if not task[1].exists()]


def main():
    cache = Path(sys.argv[1])
    cache.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(12) as pool:
        for future in [pool.submit(save, *arguments) for save, *arguments in plan(cache)]:
            future.result()


if __name__ == "__main__":
    main()
