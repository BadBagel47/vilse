# Walking graph (F-028)

`build.py` turns OpenStreetMap footpaths and streets into small tiles under `data/walk/`,
which the app (`js/walk.js`) loads around a walk to draw the route along the streets.
No routing service is involved: the route is found in the browser.

Run by `.github/workflows/walk-data.yml` once a month and when this folder changes.
Area: Uppsala län (bbox in the workflow). Data © OpenStreetMap contributors, licensed under
the Open Database License 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); the tiles
are a derived database under the same licence.
