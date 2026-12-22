import { render } from 'preact';
import './styles/tokens.css';
import './styles/base.css';
import './styles/camera.css';
import './styles/item.css';
import './styles/voice.css';
import './styles/gateway.css';
import { App } from './app';

render(<App />, document.getElementById('app')!);