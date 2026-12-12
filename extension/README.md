# MeLikee for Chrome (lightweight)

Adds the page you're on, or any link you right-click, to your MeLikee list.
It's a thin shell: it opens `melikee.app/?add=<link>` in a small window and the
web app matches the product and saves it, signed in as whoever is signed in to
melikee.app in this Chrome. No account or data lives in the extension.

## Install on your computer (developer mode)

1. Get this `extension` folder onto your computer (download the repo, or just this folder).
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `extension` folder.
5. Pin it: click the puzzle-piece icon in the toolbar, then the pin next to MeLikee.
6. Once: go to https://melikee.app in that Chrome and sign in with your phone number.

## Use it

- On a product page, click the MeLikee button: a small MeLikee window opens with
  the product found. Pick the list, then **Want it**. It shows up on your phone too.
- Or right-click any link: **Add link to MeLikee**.

After code changes in this folder, click the reload arrow on the MeLikee card in
`chrome://extensions`. Changes to the web app need nothing: the extension always
opens the live melikee.app.
