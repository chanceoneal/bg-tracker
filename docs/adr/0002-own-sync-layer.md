# Build our own offline sync layer

**Date:** 2026-12-17
**Status:** Accepted

## Context

BgTracker must work with no connection (feature map, decision 1). Plays, scores and collection changes are saved on the device first and synced later. The users are a handful of friends. Each play has one person logging it, so two people editing the same record is rare. The API owns logins and permissions (ADR 0001).

## Decision

BgTracker has its own small sync layer:

- **On the device:** an IndexedDB database through Dexie, holding the user's synced records, cached reference data such as games, and an **outbox** of changes not yet sent.
- **On the server:** a push endpoint that applies outbox changes and a pull endpoint that returns changes since a cursor. Every accepted change gets an increasing sequence number, so clients never rely on their own clocks.
- **Record IDs are created on the device** (UUIDs), so sending the same change twice is harmless.
- **Last write wins per record**, in the order the server receives changes. Deletes are kept as tombstones so they sync.

## Options considered

1. **Our own sync layer with Dexie (chosen).** Small, about 30 kB. It runs through our API and logins, and the data's low conflict rate keeps the rules simple. We own the sync code and its tests.
2. **PowerSync with a browser SQLite database.** Proven syncing and live queries, but it is an extra service and needs our tokens set up so it can check them. Its database code alone, roughly 1 MB or more, would break the build's 1 MB limit.
3. **A local-first database that syncs itself, such as RxDB.** The least code, but it syncs around our API, which works against the API owning permissions.
4. **Service worker queueing (ruled out).** Angular's service worker only caches reads, and background sync is not available in iPhone Safari.

## Consequences

- Sync only happens while the app is open: on launch, when the connection returns, when the app comes back to the foreground, and shortly after each change. There is no background sync on iPhones.
- The app asks for persistent storage. An app installed to the home screen is protected from Safari's clearing of stored data for unvisited sites.
- Every feature that creates user data registers its tables with the sync layer instead of calling the API directly.
- If BgTracker ever needs real-time collaborative editing of one record, this decision needs revisiting.
