import React from 'react';
import Dragula from 'dragula';
import 'dragula/dist/dragula.css';
import Swimlane from './Swimlane';
import './Board.css';

const API = '/api/v1/clients';
const LANES = [
  { key: 'backlog', status: 'backlog', title: 'Backlog' },
  { key: 'inProgress', status: 'in-progress', title: 'In Progress' },
  { key: 'complete', status: 'complete', title: 'Complete' },
];

const groupClients = clients => {
  const lanes = { backlog: [], inProgress: [], complete: [] };
  [...clients].sort((a, b) => a.priority - b.priority).forEach(client => {
    const lane = LANES.find(item => item.status === client.status);
    if (lane) lanes[lane.key].push(client);
  });
  return lanes;
};

export default class Board extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      clients: { backlog: [], inProgress: [], complete: [] },
      error: null,
    };
    this.swimlanes = {
      backlog: React.createRef(),
      inProgress: React.createRef(),
      complete: React.createRef(),
    };
    this.originalPosition = null;
    this.persistQueue = Promise.resolve();
    this.unmounted = false;
    this.handleDrag = this.handleDrag.bind(this);
    this.handleDrop = this.handleDrop.bind(this);
  }

  async loadClients() {
    try {
      const response = await fetch(API);
      if (!response.ok) throw new Error('Unable to load cards from the backend.');
      const clients = await response.json();
      if (!this.unmounted) this.setState({ clients: groupClients(clients), error: null });
    } catch (error) {
      if (!this.unmounted) this.setState({ error: error.message });
    }
  }

  componentDidMount() {
    this.unmounted = false;
    this.loadClients();
    this.drake = Dragula(LANES.map(lane => this.swimlanes[lane.key].current));
    this.drake.on('drag', this.handleDrag);
    this.drake.on('drop', this.handleDrop);
  }

  componentWillUnmount() {
    this.unmounted = true;
    if (this.drake) this.drake.destroy();
  }

  handleDrag(element, source) {
    this.originalPosition = {
      source,
      nextSibling: element.nextSibling,
    };
  }

  handleDrop(element, target) {
    if (!target || !this.originalPosition) return;

    const byId = {};
    Object.keys(this.state.clients).forEach(key => {
      this.state.clients[key].forEach(client => { byId[String(client.id)] = client; });
    });

    // Read the dragged DOM order before restoring the element.
    const updated = { backlog: [], inProgress: [], complete: [] };
    for (const lane of LANES) {
      const container = this.swimlanes[lane.key].current;
      updated[lane.key] = Array.from(container.children).map(card => {
        const client = byId[card.getAttribute('data-id')];
        return client ? { ...client, status: lane.status } : null;
      }).filter(Boolean).map((client, index) => ({ ...client, priority: index + 1 }));
    }

    const movedId = element.getAttribute('data-id');
    const destination = LANES.find(lane => this.swimlanes[lane.key].current === target);
    const position = destination && updated[destination.key].findIndex(client => String(client.id) === movedId);

    // Dragula moved a DOM node. Put it back, then let React render the new state.
    const { source, nextSibling } = this.originalPosition;
    if (nextSibling && nextSibling.parentNode === source) {
      source.insertBefore(element, nextSibling);
    } else {
      source.appendChild(element);
    }
    this.originalPosition = null;

    if (!destination || position < 0) return;
    this.setState({ clients: updated, error: null });

    // Serialize writes so rapid drags are persisted in the same order.
    this.persistQueue = this.persistQueue.catch(() => {}).then(async () => {
      const response = await fetch(`${API}/${encodeURIComponent(movedId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: destination.status, priority: position + 1 }),
      });
      if (!response.ok) throw new Error('Unable to save card position.');
    }).catch(async error => {
      if (!this.unmounted) {
        await this.loadClients();
        this.setState({ error: error.message });
      }
    });
  }

  renderSwimlane(name, clients, ref) {
    return <Swimlane name={name} clients={clients} dragulaRef={ref} />;
  }

  render() {
    return (
      <div className="Board">
        {this.state.error && <div role="alert" className="alert alert-danger">{this.state.error}</div>}
        <div className="container-fluid">
          <div className="row">
            {LANES.map(lane => (
              <div className="col-md-4" key={lane.key}>
                {this.renderSwimlane(lane.title, this.state.clients[lane.key], this.swimlanes[lane.key])}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }
}
