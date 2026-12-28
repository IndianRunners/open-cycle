# Help build Open Cycle

You do not need to code. Tell us about a race, fix a line in the guide, or report something that broke.

## Add or fix a race

[Fill in this short form](https://github.com/IndianRunners/open-cycle/issues/new?template=race.yml). Every race needs a date and a link to the organiser's own page, so riders can check it.

To add it yourself, open `races.html`, copy an `<li class="oc-race">` and change:

- `data-kind`: `race`, `ultra` or `ride` (a ride is not a race)
- `data-end`: the last day, as `2027-02-21`. The event hides itself after that
- the date, name, place, distances and link

Keep the list in date order.

## Improve the guide

Edit `guide.html`. Short sentences, plain words, no brands and no paid links. Say where a safety or health fact comes from.

## Report a problem or share an idea

[Fill in this form](https://github.com/IndianRunners/open-cycle/issues/new?template=problem.yml). Issues are public, so do not attach a GPX that starts at your home.

## Change the code

1. Fork the repo and open `index.html` in a browser. There is nothing to install.
2. Make one change at a time. No frameworks, no trackers, no new network calls.
3. Write your own code. Learn from other projects, but do not paste from them.
4. Run `node check.js`. It should print `ok`.
5. Look at the page on a phone-sized screen, then open a pull request that says what changed and why.

By contributing, you agree that your work is shared under the [MIT licence](LICENSE).

Be kind. No one rides alone.
