// What `work` answers, or null when it takes longer than that.
function within(ms, work) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, null); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

module.exports = { within };
