// Two windows use this page: the hidden sound converter and the voice typing bar.
if (location.hash === "#bar") import("./bar.jsx");
else import("./codec.js");
