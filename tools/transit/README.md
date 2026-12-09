# Stops and lines (F-025)

`build.py` turns a GTFS Regional zip (Trafiklab, Samtrafiken; CC0 1.0) into small files
under `data/transit/<operator>/`: the stations with the lines that stop there, and the
list of lines, and each line's route along the streets (`shapes/`). The app loads them to
show stops on the map, filter them by line, draw chosen lines (F-032) and draw rides along
the streets (F-018).

Run by `.github/workflows/transit-data.yml` every week and when this folder changes, with
the repository secret `TRAFIKLAB_GTFS_STATIC_KEY`. Operators: UL for now.
