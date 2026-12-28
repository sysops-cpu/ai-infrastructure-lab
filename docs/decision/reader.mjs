const items = [...document.querySelectorAll('.spread')],
  prev = document.querySelector('#previous'),
  next = document.querySelector('#next'),
  view = document.querySelector('#view'),
  pos = document.querySelector('#position');
let index = 0,
  all = false;
function show(i, change = false) {
  if (i < 0 || i >= items.length) return;
  index = i;
  items.forEach((s, j) => (s.hidden = !all && j !== index));
  prev.disabled = index === 0;
  next.disabled = index === items.length - 1;
  view.textContent = all ? 'One slide at a time' : 'Show all slides';
  pos.textContent = all ? 'All 6' : index + 1 + ' / ' + items.length;
  pos.parentElement.hidden = all;
  if (change) history.replaceState(null, '', '#slide-' + (index + 1));
}
function go(i) {
  if (i < 0 || i >= items.length) return;
  show(i, true);
  const rect = items[index].getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight) items[index].scrollIntoView();
}
prev.addEventListener('click', () => go(index - 1));
next.addEventListener('click', () => go(index + 1));
view.addEventListener('click', () => {
  all = !all;
  show(index);
  items[index].scrollIntoView();
});
window.addEventListener('keydown', (e) => {
  if (all || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    go(index + (e.key === 'ArrowRight' ? 1 : -1));
  }
});
const fromHash = () => {
  const at = items.findIndex((s) => '#' + s.id === location.hash);
  show(at < 0 ? 0 : at);
};
window.addEventListener('hashchange', fromHash);
document.querySelector('.controls').hidden = false;
fromHash();
