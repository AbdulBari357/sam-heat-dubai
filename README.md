# SAM-Heat Dubai

Interactive map of Dubai's surface heat hotspots in summer 2019 and summer 2025, with a first test of how well colour satellite imagery can predict them.

This is the baseline stage of a proposed SAM-Heat study. The Segment Anything Model is not used yet.

## Results

| Test on unseen 5 km blocks | F1 |
|---|---|
| Location only | 0.35 |
| RGB | 0.60 |
| RGB and infrared | 0.66 |
| RGB, trained on 2019 and tested on 2025 | 0.52 |

Open ground that was built on warmed 1.6 °C less by day than open ground left alone. There was no clear difference at night.

## Structure

```
index.html            Page
assets/css            Styles
assets/js             Map, charts and page logic
assets/images         Landsat composites and icon
data/dashboard.js     Processed layers and statistics
pipeline/config.py    Study area, dates and places
pipeline/fetch.py     Download source data
pipeline/analyse.py   Hotspots, change and model tests
```

## Run locally

Open `index.html` in a browser. No build step or account is required.

To rebuild the data:

```
pip install -r requirements.txt
python pipeline/fetch.py cache
python pipeline/analyse.py cache .
```

## Data sources

- Landsat 8 Collection 2 Level 2, USGS, via Microsoft Planetary Computer
- MYD11A2 v6.1, NASA, via ORNL DAAC
- Annual land cover, Esri and Impact Observatory (CC BY 4.0), via Microsoft Planetary Computer

## Limits

- Daytime heat is shown at 90 m and night heat at 1 km.
- Land cover ends in 2023.
- Two summers do not establish a trend, and the links shown are not causes.
