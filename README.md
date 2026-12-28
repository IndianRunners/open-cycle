# Open Cycle

A ride report for group rides. Give it a GPX and a target average speed, and it tells you the distance, the climbing, the route on a map, and the time the group reaches each checkpoint and regroup point.

A group ride does not have one finish time. It stops to regroup, so the question at every turn is "when does the group get here". Open Cycle answers that at whatever average you pick, and the times move as you move the slider.

**powered by [Morning Pedal](https://morningpedal.anypath.link/) by PuneRunners**

![Open Cycle at desktop width](screenshot-desktop.png)

## Run it

Download the folder and open `index.html` in a browser. No build step, no install, no server, no account. It works from a plain file open (`file://`).

Load your own ride with **Load a GPX**. The file is read in the browser and never uploaded anywhere. **Save this ride** keeps it in this browser only, so it opens again without the file.

The one network call is the forecast, made only when you press **Get the forecast**. It sends five spots on the route, rounded to about 1 km, and the day to [Open-Meteo](https://open-meteo.com/). Its free service is for non-commercial use, under 10,000 calls a day.

Deep links work too, for sharing a report at a set speed and start time:

```
index.html?speed=24.5&start=06:15&stop=5
```

## What it shows

- Distance, total climbing, ride time at your average, and the finish time
- The route drawn on a map with numbered checkpoints
- A checkpoint table: kilometres, the clock time the group gets there, and the riding time since the previous point
- The elevation profile, with the high point, the low point and the steepest 200 m
- Weather and wind for the ride day, up to 15 days ahead: temperature, rain chance, wind and gusts at five spots for the hour the group is there, and how many kilometres are into a headwind
- Three controls: average speed (10 to 35 km/h), start time, and minutes per stop. That last one sets every stop at once; each point in the list then has its own field, so the chai stop gets ten minutes and the quick regroup gets two
- **Send on WhatsApp**, which opens WhatsApp with the whole plan written out. A link is included for the sample ride only, because a GPX you load never leaves your browser
- **Save the ride card**, a 1080 by 1350 PNG drawn in the brand kit: the ride, the route on the map with numbered points, the four totals and the checkpoint times. Sized for a group chat or a story
- **Splits as CSV**, the checkpoint table as a spreadsheet, with kilometres, clock time, riding time since the previous point and minutes stopped
- **Ride as GPX**, the route as loaded, with the checkpoints as waypoints, so it goes back into a head unit or a route planner
- **Print**, a paper copy without the controls
- **Saved rides**, in the browser's own storage: the route, the stops, the average and the start time come back later. Nothing is uploaded, the last twelve are kept, and clearing site data clears them

## What it reads from the GPX

| GPX | Used as |
| --- | --- |
| `<trkpt>` track points | the route. Falls back to `<rtept>` if there is no track |
| `<ele>` elevation | total climbing. No elevation in the file, no climbing number |
| `<wpt>` waypoints | checkpoints. Each snaps to the nearest point on the track. `<name>` is the label, `<desc>` an optional role |

A file with no waypoints still works: you get the start and the finish.

## How the numbers are made

- **Distance** is the haversine sum over the track.
- **Climbing** smooths the elevation over five points, then counts rises with a 0.75 m threshold so GPS noise does not inflate it. It is a rough number on purpose. Barometric elevation in a file is better than GPS elevation.
- **Times** are moving time at the average you set. The clock column adds that to your start time, plus the minutes stopped at every point between the start and the finish, each point counted with its own stop. Red lights and longer chai stops are not in it, so real arrivals will be later. Ride to the road, not the clock.
- **The ride card** projects the route the same way the page map does, draws the OpenStreetMap context when the ride is inside the baked basemap, and nudges two checkpoints that land on top of each other apart, with a thin leader line back to the spot.

## The sample route

Morning Pedal by PuneRunners, first Sunday ride, 13 December 2026: Copper Chocs, Viman Nagar to Garware Chowk, Deccan Gymkhana. 17.22 km, five points: Copper Chocs (start), Poonawala Golf Course Yerwada, Sangamwadi signal, COEP JM Road, Garware Chowk (finish).

The trace is the club's own route as drawn on onthegomap.com/s/s3ss4idu, decoded from that share link: 451 points, 17.23 km by haversine against 17.22 km in the route planner. It is that trace, not a redraw. The club's GPX carried no elevation, so elevation was sampled from the Open-Meteo elevation API and stored in `sample-route.gpx` and `sample-route.js`.

## Files

| File | What it is |
| --- | --- |
| `index.html` | the page |
| `races.html` | upcoming cycle races, ultras and rides in India. Add an event by copying an `<li>`; it hides itself once it is over |
| `guide.html` | cycling accessories of every kind, and short how-to guides |
| `style.css` | Morning Pedal brand kit styling, fonts embedded |
| `app.js` | GPX parsing, distance, climbing, splits, map, the ride card, the CSV and GPX exports, saved rides |
| `check.js` | checks the stop, gradient, wind, CSV and GPX sums: `node check.js` |
| `sample-route.js` | the preloaded ride |
| `sample-route.gpx` | the same ride as a GPX you can load or copy |
| `basemap-pune.js` | OpenStreetMap context for the sample area |

## Map

Roads, water, parks and rail around the sample route, pulled from OpenStreetMap through Overpass and simplified to about 5,000 points. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. A GPX outside that area draws without a basemap; the route line, the checkpoints and the scale bar still work.

## Brand and type

Designed in the Morning Pedal brand kit: Pre-dawn Indigo `#2B3272`, Mist Paper `#FAF6EF`, Ink `#1C1917`, Saffron Sunrise `#F4570A` for the one accent, Marigold `#FFB627`, Deccan Maroon `#77202D`. Flat colour only, no gradients, glows or soft shadows.

Anton, Mukta and IBM Plex Mono, subset and embedded in `style.css`, all SIL Open Font License.

## Help out

Add a race, fix the guide, or change the code: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE). Use it, change it and share it, and keep the copyright notice.

Not covered by it: the Open Cycle, Morning Pedal and PuneRunners names and logos, the map data in `basemap-pune.js` (© OpenStreetMap contributors, ODbL) and the embedded fonts (SIL Open Font License).
