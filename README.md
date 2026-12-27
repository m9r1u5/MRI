# MRI 3D

Turns MRI scan pictures into a 3D model on your phone. Turn it, peel off the outer layers, cut it open, pick out one part, and save it for 3D printing.

**For learning and viewing only.** It is not a medical device and must not be used for diagnosis or treatment.

- Scans are opened and built on the phone. Nothing is uploaded, and nothing is kept unless you tap Save.
- Android APK: **[download the latest](https://github.com/m9r1u5/MRI/releases/latest/download/MRI-3D.apk)**
- Web app for Android and iPhone: **https://m9r1u5.github.io/MRI/** (after switching on GitHub Pages: Settings, Pages, Deploy from a branch, `main`, `/ (root)`, Save)

## What it can open

| Choose | What it is | Result |
|---|---|---|
| **Scan files** | DICOM files from the hospital CD, or a ZIP of the CD | Best. Real sizes, and left and right are known |
| **Separate pictures** | JPG or PNG, one per slice, 10 or more | Good. Sizes are a guess, so you may need Stretch |
| **Mixed close-ups of film** | Under Separate pictures: photos of head film from different directions | Roughest. The app sorts them into top, front and side, cuts out the main slice and lines them up. Head scans only |
| **Film or sheet** | A photo of a film or page with rows of slices | Rougher, depends on the photo |

One single slice has no depth, so it can't become a 3D model. With ordinary pictures the left and right side can be swapped, because pictures don't record it.

## Files

| File | What it is |
|---|---|
| `index.html`, `style.css` | Screens and look |
| `app.js` | Opening files, controls, saving, install and update |
| `worker.js` | Reads the scans, joins the slices, finds the body, picks parts, makes the STL |
| `sort.js`, `sort.bin` | Sorts and cuts out mixed close-up photos of head film. The scripts that trained it are in `tools/` |
| `render.js` | Draws the 3D model (WebGL 2), with a backup that works without the graphics chip |
| `sample.bin` | The sample brain |
| `vendor/` | Decoders for compressed scan files. `tools/` holds their build inputs (esbuild) |
| `sw.js` | Keeps the web app on the phone |
| `signing/debug.keystore` | Test signing key, so updates install over the old version. It is public: make a private key before publishing on Google Play |

## Publishing an update

1. Change the version in `version.json`, `app.js` (`VERSION`) and `sw.js` (`V`). All three must match.
2. Push to `main`. GitHub builds the APK and publishes it under Releases.
3. On the phone, tap **Update** on the first screen.

Credits and licences are in [CREDITS.md](CREDITS.md).
