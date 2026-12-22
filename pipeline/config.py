import numpy as np
from rasterio.transform import from_origin
from rasterio.warp import transform_bounds

YEARS = (2019, 2025)
LAND_COVER_YEARS = (2019, 2023)
LANDSAT_DATES = ("06-01", "06-17", "07-03", "07-19", "08-04", "09-05")

BOUNDS = (55.10, 25.00, 55.45, 25.32)
CRS = "EPSG:32640"
FINE, DAY, NIGHT = 30, 90, 990
MARGIN = 24 * NIGHT

_left, _bottom, _right, _top = transform_bounds("EPSG:4326", CRS, *BOUNDS)
LEFT = np.floor(_left / NIGHT) * NIGHT
TOP = np.ceil(_top / NIGHT) * NIGHT
WIDTH = int(np.ceil((_right - LEFT) / NIGHT)) * NIGHT
HEIGHT = int(np.ceil((TOP - _bottom) / NIGHT)) * NIGHT

PLACES = {
    "Deira": (25.268, 55.318),
    "Downtown": (25.197, 55.274),
    "Al Quoz Industrial": (25.130, 55.232),
    "Dubai Hills": (25.105, 55.255),
    "Dubai Marina": (25.080, 55.142),
    "Jumeirah Village": (25.057, 55.208),
    "Meydan": (25.155, 55.300),
    "Mirdif": (25.220, 55.420),
    "Ras Al Khor Industrial": (25.178, 55.368),
    "Dubai Airport": (25.253, 55.364),
    "Jumeirah": (25.205, 55.243),
}


def grid(cell, margin=0):
    transform = from_origin(LEFT - margin, TOP, cell, cell)
    return transform, (WIDTH + 2 * margin) // cell, HEIGHT // cell
