export function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children.filter(Boolean));
  return node;
}

export const status = (state, text) => element('span', { className: `status ${state}` }, element('span', { textContent: text }));
