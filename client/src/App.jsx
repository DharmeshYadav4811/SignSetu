import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Translate from './pages/Translate';
import Collect from './pages/Collect';
import './App.css';

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Translate />} />
        <Route path="/collect" element={<Collect />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
