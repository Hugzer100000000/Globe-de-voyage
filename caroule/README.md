# Ça roule

Every STIB-MIVB, De Lijn and TEC vehicle in Brussels, moving on a map. Unofficial, not affiliated with the operators.

- **Timetable mode (offline):** positions are computed from each line's drawn route and the timed minutes between stops.
- **Live mode:** STIB positions from the Belgian Mobility open data feed, moved at timetable pace between refreshes. De Lijn and TEC stay on the timetable.
- `build.py` turns the official GTFS files into `data/net.json`. A GitHub Action runs it every Monday and Thursday.

Data: Source: STIB-MIVB, De Lijn, LETEC - Open Data, dates in `data/meta.json`, via https://data.belgianmobility.io, CC BY 4.0. Modified: lines cropped to the Brussels area, routes simplified.

After changing the app, bump `VERSION` in `sw.js`.
