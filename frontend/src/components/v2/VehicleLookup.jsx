import { useEffect } from 'react';
import { applySEO } from '../../utils/seo';
import { V2Header, V2Footer } from './Chrome';
import VehicleLookup from '../VehicleLookup';

// Departure: the five tools (VIN decoder, recalls, safety ratings, complaints,
// fuel economy) keep their working forms/results inside a v2 pane rather than
// being re-implemented — behavior and NHTSA data sources are unchanged.
const VehicleLookupV2 = () => {
  useEffect(() => {
    applySEO({ title: 'Garage tools — CarMatch', description: 'Decode a VIN, check recalls, safety ratings, complaints and fuel economy.' });
  }, []);

  return (
    <div className="v2">
      <V2Header />
      <main className="v2-main">
        <span className="v2-eyebrow">Owner resources　 /　 Research</span>
        <h1>Garage tools</h1>
        <div className="v2-two">
          <div>
            <div className="v2-pane">
              <VehicleLookup />
            </div>
          </div>
          <aside className="v2-aside">
            <div className="v2-pic v2-p5" role="img" aria-label="Workshop photography" />
            <h2 style={{ marginTop: 24 }}>Your vehicle report</h2>
            <div className="v2-line" style={{ cursor: 'default' }}>
              <span className="v2-eyebrow">01</span>
              <span><strong>VIN decoder</strong><p>Year, make, model, body and powertrain from the VIN</p></span>
              <span aria-hidden="true">↗</span>
            </div>
            <div className="v2-line" style={{ cursor: 'default' }}>
              <span className="v2-eyebrow">02</span>
              <span><strong>Recalls, ratings, complaints</strong><p>NHTSA campaign data for the decoded vehicle</p></span>
              <span aria-hidden="true">↗</span>
            </div>
            <div className="v2-line" style={{ cursor: 'default' }}>
              <span className="v2-eyebrow">Source</span>
              <span><strong>NHTSA vPIC + fueleconomy.gov</strong><p>Confirm decoded details before saving to your garage.</p></span>
              <span aria-hidden="true">↗</span>
            </div>
          </aside>
        </div>
      </main>
      <V2Footer />
    </div>
  );
};

export default VehicleLookupV2;
