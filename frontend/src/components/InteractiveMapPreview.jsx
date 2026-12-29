import React, { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { Map as MapIcon, Layers } from "lucide-react";
import { COMPLIANT_TILE_PROVIDERS } from "../engine/tileService";

const MAP_LAYERS = [
  { id: "roadmap", label: "Map" },
  { id: "satellite", label: "Satellite" },
  { id: "terrain", label: "Terrain" },
  { id: "dark", label: "Dark" },
  { id: "natural_earth", label: "Natural Earth" },
];

const ROUTE_COLORS = {
  dark_map: "#00f5a0",
  satellite: "#fbbf24",
  minimal: "#22d3ee",
  memories: "#ea580c",
};

function buildRasterStyle(layerId) {
  if (layerId === "natural_earth") {
    return {
      version: 8,
      sources: {
        "natural-earth": {
          type: "geojson",
          data: "/data/natural_earth_countries.json",
          attribution: "Map data © Natural Earth (Public Domain)",
        },
      },
      layers: [
        {
          id: "ne-ocean",
          type: "background",
          paint: { "background-color": "#0b1628" },
        },
        {
          id: "ne-land",
          type: "fill",
          source: "natural-earth",
          paint: { "fill-color": "#1a2a42" },
        },
        {
          id: "ne-borders",
          type: "line",
          source: "natural-earth",
          paint: { "line-color": "rgba(120,170,220,0.45)", "line-width": 1 },
        },
      ],
    };
  }

  const provider =
    COMPLIANT_TILE_PROVIDERS[layerId] || COMPLIANT_TILE_PROVIDERS.dark;

  const sources = {
    "base-tiles": {
      type: "raster",
      tiles: provider.rasterTiles,
      tileSize: 256,
      attribution: provider.attribution,
      maxzoom: provider.maxZoom,
    },
  };
  const layers = [
    {
      id: "compliant-base",
      type: "raster",
      source: "base-tiles",
    },
  ];
  if (provider.overlayRasterTiles?.length) {
    sources["label-tiles"] = {
      type: "raster",
      tiles: provider.overlayRasterTiles,
      tileSize: 256,
      maxzoom: provider.maxZoom,
    };
    layers.push({
      id: "compliant-labels",
      type: "raster",
      source: "label-tiles",
    });
  }

  return {
    version: 8,
    sources,
    layers,
  };
}

export default function InteractiveMapPreview({
  journeys,
  theme,
  offlineOnly,
  mapLayer,
  onMapLayerChange,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const activeLayer =
    mapLayer || (theme === "satellite" || theme === "minimal" ? "satellite" : "roadmap");

  useEffect(() => {
    if (offlineOnly || !containerRef.current || !journeys?.length) return;

    const features = journeys
      .filter((j) => j.waypoints?.length >= 2)
      .map((j) => ({
        type: "Feature",
        properties: {
          id: j.id,
          mode: j.activity_type,
          dist: j.distance_km,
          trip_color: j.trip_color || "#1a73e8",
          trip_index: j.trip_index || 1,
        },
        geometry: {
          type: "LineString",
          coordinates: j.waypoints.map((p) => [p.lng, p.lat]),
        },
      }));

    if (!features.length) return;

    const pinFeatures = [];
    journeys.forEach((j, idx) => {
      if (j.start_location) {
        pinFeatures.push({
          type: "Feature",
          properties: { role: idx === 0 ? "start" : "stop", label: j.start_label || "Start" },
          geometry: { type: "Point", coordinates: [j.start_location.lng, j.start_location.lat] },
        });
      }
      if (j.end_location) {
        pinFeatures.push({
          type: "Feature",
          properties: { role: "end", label: j.end_label || "End" },
          geometry: { type: "Point", coordinates: [j.end_location.lng, j.end_location.lat] },
        });
      }
    });

    const routeGeoJson = { type: "FeatureCollection", features };
    const pinGeoJson = { type: "FeatureCollection", features: pinFeatures };
    const color =
      activeLayer === "roadmap"
        ? "#1a73e8"
        : activeLayer === "satellite"
        ? "#fbbf24"
        : ROUTE_COLORS[theme] || "#00f5a0";

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildRasterStyle(activeLayer),
      center: features[0].geometry.coordinates[0],
      zoom: 6,
      attributionControl: true,
    });
    mapRef.current = map;

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    map.on("load", () => {
      map.addSource("routes", { type: "geojson", data: routeGeoJson });
      map.addLayer({
        id: "routes-outline",
        type: "line",
        source: "routes",
        paint: {
          "line-color": activeLayer === "roadmap" ? "#ffffff" : "#000000",
          "line-width": 7,
          "line-opacity": activeLayer === "roadmap" ? 0.85 : 0.45,
        },
      });
      map.addLayer({
        id: "routes-line",
        type: "line",
        source: "routes",
        paint: {
          "line-color": ["coalesce", ["get", "trip_color"], color],
          "line-width": 4.2,
          "line-opacity": 0.98,
        },
      });

      if (map.getLayer("compliant-labels")) {
        map.moveLayer("compliant-labels");
      }

      map.addSource("pins", { type: "geojson", data: pinGeoJson });
      map.addLayer({
        id: "pins-circle",
        type: "circle",
        source: "pins",
        paint: {
          "circle-radius": 5.5,
          "circle-color": ["match", ["get", "role"], "start", "#16a34a", "end", "#ea4335", "#1a73e8"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });

      const bounds = new maplibregl.LngLatBounds();
      features.forEach((f) =>
        f.geometry.coordinates.forEach((c) => bounds.extend(c))
      );
      if (!bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: 42, duration: 0 });
      }
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [journeys, theme, activeLayer, offlineOnly]);

  return (
    <div className="overflow-hidden rounded-2xl border border-panelBorder bg-panel/70">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-panelBorder/70 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <MapIcon className="h-4 w-4 text-cyan-400" />
          <span className="text-xs font-bold text-white">Interactive Route Map</span>
        </div>

        {!offlineOnly && (
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-obsidian/80 p-0.5">
            <Layers className="ml-1.5 mr-0.5 h-3 w-3 text-slate-400" />
            {MAP_LAYERS.map((layer) => (
              <button
                key={layer.id}
                onClick={() => onMapLayerChange && onMapLayerChange(layer.id)}
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                  activeLayer === layer.id
                    ? "bg-cyan-500/25 text-cyan-200"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {layer.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {offlineOnly ? (
        <div className="flex h-56 flex-col items-center justify-center bg-obsidian/70 px-4 text-center">
          <MapIcon className="mb-2 h-8 w-8 text-cyan-500/40" />
          <p className="text-xs font-semibold text-slate-300">Zero External Tile Requests Enabled</p>
          <p className="mt-1 max-w-xs text-[11px] text-slate-500">
            Disable Offline mode in Privacy to view live Google Maps tiles.
          </p>
        </div>
      ) : (
        <div ref={containerRef} className="h-64 w-full bg-slate-200" />
      )}
    </div>
  );
}
