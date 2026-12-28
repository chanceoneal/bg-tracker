# Photo reading trial

Measures how well the models read real photos, before a kind of photo is offered in the app. The bar for each kind is in the piece 8 spec, under "Check first".

1. Put photos (JPEG, PNG or HEIC) in `trial/photos/`. Git ignores that folder.
2. Next to each, put a JSON file of the same name with the right scores.
3. In `server/`, run `npm run trial`. It needs a Wrangler login, and sends each photo to Workers AI once per model, which uses the account's daily allowance. Another folder can be given: `npm run trial -- <folder>`. Add `--raw` to see each model's own answer.

`wingspan.json`, for `wingspan.jpg`:

```json
{
  "kind": "sheet",
  "rounds": 1,
  "rows": [{ "name": "Birds" }, { "name": "Eggs", "kind": "count", "points": 1 }],
  "players": [
    { "name": "Ann", "color": "red", "total": 84, "values": { "Birds": 40, "Eggs": 12 } },
    { "name": "Ben", "total": 71, "values": { "Birds": 38, "Eggs": null } }
  ]
}
```

- `kind`: `sheet`, `track`, `screen` or `board`. A track needs only players, colors and totals.
- Rows are `number` unless `kind` says otherwise. A `choice` row lists its `options`. A row with `"perRound": true` takes a list of values, one per round.
- Leave out, or write `null` for, anything the photo doesn't show. A value read there counts as a mistake.
