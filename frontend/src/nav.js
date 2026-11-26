export const go = (path) => {
  window.location.hash = path;
  window.scrollTo(0, 0);
};
