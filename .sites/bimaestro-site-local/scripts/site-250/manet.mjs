// Bookmark in the archived site's local axes, in metres. Only used to
// set the camera and clip the independent inspection render.
export function streetView(r) {
  const len=Math.hypot(76.5,38.7);
  return {
    wall:{east:r.east-139.9,north:r.north-109.6,ux:-76.5/len,uy:38.7/len,width:70},
    ground:r.alt+2.9,
  };
}
