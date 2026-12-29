# jacobsilberberg.cv

My site. A black and white page with a skateboard on it, and three things hidden at the bottom.

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:3000. It opens on a skateboard, and pressing it opens the page. That happens once per tab, so open a new tab to see it again.

`npm run build` makes the production version. It is fully static.

## Change things

- **Words, links, dates:** all of it is in `content/site.ts`.
- **Claude code streak:** counts up by itself from `STREAK_START` in the same file. If the streak breaks, change that date.
- **Dialog:** its link is empty until the repo is public. Put the URL in `hackathons` in `content/site.ts`.

## How it fits together

| Where | What |
| --- | --- |
| `lib/board` | the skateboard: shape, deck graphic, trick curves, pop and landing sounds |
| `lib/park/line.ts` | the line the board skates as you scroll, as a pure function of time |
| `lib/park/pieces.ts` | ledge, rail, quarter pipe, stairs |
| `lib/matter` | lifts the page's real words out of the DOM so the games can move them |
| `components/intro` | the opening kickflip, and the replay when you click the logo |
| `components/park` | the park beside the page. It is a still picture until you move |
| `lib/motion.ts` | decides if things move. If your device has reduced motion on, a switch at the top turns it back on for that tab |
| `components/Glide.tsx` | makes a mouse wheel roll the page instead of jumping it. Trackpads and touch are left alone |
| `games/` | drums, surf and skate. Each loads only when you go near its word |

`/#drums`, `/#surf` and `/#skate` open the games directly.

`public/board.webp`, `logo.webp`, `park-side.webp` and `park-strip.webp` are renders of the 3D scenes at rest. If you change the board, the park or its camera, they need rendering again or the swap to live 3D will show.

## Deploy

Any host that runs Node works. `npm run build`, then `npm start`, which listens on `PORT`. There is nothing to configure and there are no environment variables. For the real address, add `jacobsilberberg.cv` as a custom domain on the host and copy the DNS records it shows you to wherever you bought the domain.

## Credits

Drum samples are from [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios, CC0. The type is [Geist](https://vercel.com/font).
