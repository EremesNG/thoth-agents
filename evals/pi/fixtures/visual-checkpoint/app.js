const stops = [
  {
    title: 'Shorelines',
    description: 'Shell fragments and tidal maps trace a shifting coastline.',
  },
  {
    title: 'Canopy',
    description: 'Pressed leaves record how the forest changes with elevation.',
  },
  {
    title: 'After Dark',
    description: 'Moth specimens show patterns that only emerge at night.',
  },
];

const list = document.querySelector('#stops');
const detail = document.querySelector('#stop-detail');

function showStop({ title, description }) {
  const heading = document.createElement('h3');
  heading.textContent = title;
  const paragraph = document.createElement('p');
  paragraph.textContent = description;
  detail.replaceChildren(heading, paragraph);
}

for (const stop of stops) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = stop.title;
  button.addEventListener('click', () => showStop(stop));
  item.append(button);
  list.append(item);
}
showStop(stops[0]);
