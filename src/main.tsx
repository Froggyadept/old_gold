import { render } from 'preact';
import './styles/tokens.css';
import './styles/base.css';
import './styles/camera.css';
import { App } from './app';

render(<App />, document.getElementById('app')!);