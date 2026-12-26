// catalog.js — pure data for the component catalogue, assembly stages and sections.
// No imports, no side effects beyond the exported constants and stageAt().

export const STAGES = [
  { k: 0, at: 0, name: 'Bare chassis', note: 'The welded floor, bulkhead and strut towers that everything else bolts to.' },
  { k: 1, at: 1 / 12, name: 'Bottom end', note: "The crank, block, pistons and sump go together first, forming the engine's lower half." },
  { k: 2, at: 2 / 12, name: 'Cylinder head and turbos', note: 'Head, cams, cover, turbochargers and belt drive complete the engine.' },
  { k: 3, at: 3 / 12, name: 'Gearbox', note: 'The torque converter, gearsets, casing and control unit make the eight-speed transmission.' },
  { k: 4, at: 4 / 12, name: 'Powertrain fitted', note: 'Engine and gearbox are joined and raised into the car from below as one powertrain.' },
  { k: 5, at: 5 / 12, name: 'Rear drive', note: 'Subframe, differential, half-shafts and propeller shaft carry drive to the rear wheels.' },
  { k: 6, at: 6 / 12, name: 'Suspension and steering', note: 'Arms, struts, springs, links, rack and subframe locate the wheels and aim them.' },
  { k: 7, at: 7 / 12, name: 'Brakes, exhaust, intake', note: 'Discs, calipers, exhaust and cooling pack are fitted, then the air intake is lowered onto the engine.' },
  { k: 8, at: 8 / 12, name: 'Interior', note: 'Console, dashboard, seats, steering wheel and rear bench make the cabin usable.' },
  { k: 9, at: 9 / 12, name: 'Body shell and glass', note: 'Welded to the floor first in the factory; shown apart here so you can see inside.' },
  { k: 10, at: 10 / 12, name: 'Body panels', note: 'Doors, sills, wings, bonnet and boot lid close the shell and give it shape.' },
  { k: 11, at: 11 / 12, name: 'Lights and bumpers', note: 'Bumpers, grille, headlights and tail lights finish the nose and tail of the car.' },
  { k: 12, at: 1, name: 'Wheels on', note: 'Front and rear wheels go on last, and the car stands on its own tyres.' }
];

// The powertrain group move, shared by the engine and transmission parts.
const G = { v: [0, -1.25, 0], w: [0, 1], stage: 4 };

export const CATALOG = [
  {
    id: 'floor', no: 1, name: 'Floor structure', section: 'chassis', also: [], stage: 0,
    sprung: true, inner: false, moves: [],
    facts: [['Wheelbase', '2,857 mm'], ['Front track', '1,617 mm'], ['Rear track', '1,605 mm']],
    text: "A welded steel floor and bulkhead carry the engine, suspension and body, and set the car's wheelbase and track."
  },
  {
    id: 'crankshaft', no: 2, name: 'Crankshaft', section: 'engine', also: [], stage: 1,
    sprung: true, inner: true, moves: [{ v: [0, -0.16, 0], w: [0, 0.35] }, G],
    facts: [['Layout', 'Inline six'], ['Bore × stroke', '84 × 90 mm'], ['Firing order', '1-5-3-6-2-4']],
    text: "Six crank throws turn the pistons' up-and-down motion into rotation, and send torque out to the gearbox."
  },
  {
    id: 'engine-block', no: 3, name: 'Engine block', section: 'engine', also: [], stage: 1,
    sprung: true, inner: true, moves: [G],
    facts: [['Cylinders', 'Six in line'], ['Displacement', '2,993 cm³'], ['Compression ratio', '9.3:1']],
    text: 'The block holds the six cylinders and crank, and carries the water jackets and oil galleries that keep them cool and lubricated.'
  },
  {
    id: 'pistons', no: 4, name: 'Pistons and rods', section: 'engine', also: [], stage: 1,
    sprung: true, inner: true, moves: [{ v: [0, 0.13, 0], w: [0.3, 0.7] }, G],
    facts: [['Bore', '84 mm'], ['Stroke', '90 mm'], ['Firing interval', '120 degrees']],
    text: 'Pistons slide in the bores and turn combustion pressure into force on the rods, which push the crankshaft round.'
  },
  {
    id: 'sump', no: 5, name: 'Oil sump', section: 'engine', also: [], stage: 1,
    sprung: true, inner: true, moves: [{ v: [0, -0.34, 0], w: [0.65, 1] }, G],
    facts: [['Function', 'Holds the engine oil'], ['Position', 'Under the crankshaft'], ['Clearance', 'Steering rack passes beneath the front']],
    text: 'The sump collects oil draining from the engine and feeds the pump, which sends it back up to the bearings and cams.'
  },
  {
    id: 'cylinder-head', no: 6, name: 'Cylinder head', section: 'engine', also: [], stage: 2,
    sprung: true, inner: true, moves: [{ v: [0, 0.2, 0], w: [0, 0.3] }, G],
    facts: [['Valves', '24 in total'], ['Valves per cylinder', '4'], ['Injection', 'Direct, into the cylinder']],
    text: 'The head closes the top of the cylinders, holds the valves and carries the ports that admit air and let exhaust out.'
  },
  {
    id: 'valvetrain', no: 7, name: 'Camshafts and valves', section: 'engine', also: [], stage: 2,
    sprung: true, inner: true, moves: [{ v: [0, 0.35, 0], w: [0.15, 0.45] }, G],
    facts: [['Valves', '24'], ['Per cylinder', '4'], ['Camshafts', '2, intake and exhaust']],
    text: 'Camshafts open the valves in time with the pistons, letting fresh air in and exhaust out, then the springs shut them again.'
  },
  {
    id: 'cam-cover', no: 8, name: 'Engine cover and coils', section: 'engine', also: [], stage: 2,
    sprung: true, inner: true, moves: [{ v: [0, 0.5, 0], w: [0.35, 0.65] }, G],
    facts: [['Ignition coils', '6'], ['Coil placement', 'On the cover'], ['Function', 'Seals the top of the head']],
    text: 'The cover seals the head, carries the ignition coils that fire each plug, and keeps oil in and dirt out.'
  },
  {
    id: 'turbochargers', no: 9, name: 'Twin turbochargers', section: 'engine', also: [], stage: 2,
    sprung: true, inner: true, moves: [{ v: [0, 0, 0.36], w: [0.5, 0.8] }, G],
    facts: [['Turbochargers', '2'], ['Type', 'Mono-scroll'], ['Charge cooling', 'Indirect']],
    text: 'Exhaust gas spins two turbines. Each drives a compressor that packs more air into the cylinders, so more fuel can be burned.'
  },
  {
    id: 'intake', no: 10, name: 'Intake and charge cooler', section: 'engine', also: [], stage: 7,
    sprung: true, inner: true, moves: [{ v: [0, 0.95, 0], w: [0.62, 0.95] }],
    facts: [['Cooling', 'Indirect charge-air'], ['Side', 'Intake, opposite the turbos'], ['Air path', 'Filter, compressor, cooler, throttle']],
    text: "Filtered, compressed air is cooled in the plenum's charge cooler, because cool air is denser and lowers the risk of knock."
  },
  {
    id: 'accessories', no: 11, name: 'Belt drive', section: 'engine', also: [], stage: 2,
    sprung: true, inner: true, moves: [{ v: [0.34, 0, 0], w: [0.5, 0.74] }, G],
    facts: [['Drive', 'Belt from the crank'], ['Role', 'Powers engine accessories'], ['Position', 'Front of the engine']],
    text: 'A belt turned by the crank drives the alternator and air-conditioning compressor at the front of the engine; the coolant pump is electric.'
  },
  {
    id: 'torque-converter', no: 12, name: 'Torque converter', section: 'transmission', also: [], stage: 3,
    sprung: true, inner: true, moves: [{ v: [-0.07, 0, 0], w: [0, 0.3] }, G],
    facts: [['Role', 'Fluid coupling between engine and gearbox'], ['Function', 'Multiplies torque at low speed'], ['Lock-up', 'Clutch at cruising']],
    text: 'The converter uses oil to couple engine to gearbox, multiplying torque at launch and locking up once speed is settled.'
  },
  {
    id: 'gear-train', no: 13, name: 'Planetary gear train', section: 'transmission', also: [], stage: 3,
    sprung: true, inner: true, moves: [{ v: [-0.14, 0, 0], w: [0.15, 0.55] }, G],
    facts: [['Forward gears', '8'], ['Ratio spread', '5.000 to 0.640'], ['Reverse', '3.478']],
    text: 'Four planetary gearsets and five shift elements give eight forward ratios, with three elements held or locked in every gear.'
  },
  {
    id: 'gearbox-casing', no: 14, name: 'Gearbox casing', section: 'transmission', also: [], stage: 3,
    sprung: true, inner: true, moves: [{ v: [-0.68, 0, 0], w: [0.4, 0.85] }, G],
    facts: [['Gears', '8 forward'], ['Type', 'Automatic'], ['Output', 'Flange to the propeller shaft']],
    text: 'The casing holds the gearsets, clutches and oil, and carries the output flange that sends torque to the rear axle.'
  },
  {
    id: 'mechatronics', no: 15, name: 'Gearbox control unit', section: 'transmission', also: [], stage: 3,
    sprung: true, inner: true, moves: [{ v: [-0.14, -0.2, 0], w: [0.75, 1] }, G],
    facts: [['Role', 'Chooses and times each gear'], ['Inputs', 'Speed, load, driver demand'], ['Actuation', 'Electro-hydraulic valves']],
    text: 'The control unit reads speed, load and driver demand, then commands the valves that engage the right clutches and brakes.'
  },
  {
    id: 'rear-subframe', no: 16, name: 'Rear subframe', section: 'chassis', also: ['suspension'], stage: 5,
    sprung: true, inner: true, moves: [{ v: [0, -0.62, 0], w: [0, 0.3] }],
    facts: [['Carries', 'Differential, arms, springs'], ['Role', 'Locates the rear axle'], ['Mount', 'Bolts to the floor']],
    text: 'The subframe bolts to the floor and carries the differential, the five links and the rear springs as one unit.'
  },
  {
    id: 'differential', no: 17, name: 'Rear differential', section: 'transmission', also: [], stage: 5,
    sprung: true, inner: true, moves: [{ v: [0, -1.25, 0], w: [0.5, 0.8] }, { v: [-0.92, 0, 0], w: [0.3, 0.5] }],
    facts: [['Final drive', '3.154:1'], ['Lock', 'Multi-plate, electronic'], ['Role', 'Splits torque left to right']],
    text: 'The differential splits drive to the two rear wheels and lets them turn at different speeds in a corner.'
  },
  {
    id: 'half-shafts', no: 18, name: 'Half-shafts', section: 'transmission', also: [], stage: 5,
    sprung: false, inner: true, moves: [{ v: [0, -1.25, 0], w: [0.68, 1] }, { v: [-0.92, 0, 0.42], w: [0.5, 0.7] }],
    facts: [['Driven', 'Rear wheels'], ['Joints', 'Constant velocity at both ends'], ['Count', '2']],
    text: 'Two half-shafts carry drive from the differential to the rear hubs, with joints that flex as the suspension moves.'
  },
  {
    id: 'propshaft', no: 19, name: 'Propeller shaft', section: 'transmission', also: [], stage: 5,
    sprung: true, inner: true, moves: [{ v: [0, -1.25, 0], w: [0.3, 0.6] }, { v: [-0.8, 0, 0], w: [0, 0.25] }],
    facts: [['From', 'Gearbox output flange'], ['To', 'Rear differential'], ['Role', 'Transfers torque to the rear axle']],
    text: 'The propeller shaft runs from the gearbox to the rear differential, carrying torque down the middle of the car.'
  },
  {
    id: 'steering-rack', no: 20, name: 'Steering rack', section: 'steering', also: ['suspension'], stage: 6,
    sprung: false, inner: true, moves: [{ v: [0, -1.5, 0], w: [0, 0.35] }, { v: [0.42, 0, 0], w: [0, 0.2] }],
    facts: [['Ratio', 'About 15.0:1'], ['Type', 'Rack and pinion'], ['Assistance', 'Electronic']],
    text: 'Turning the wheel drives a pinion along a rack, pushing the tie rods that steer the front wheels left and right.'
  },
  {
    id: 'front-subframe', no: 21, name: 'Front subframe', section: 'chassis', also: ['suspension'], stage: 6,
    sprung: true, inner: true, moves: [{ v: [0, -1.72, 0], w: [0.15, 0.5] }],
    facts: [['Carries', 'Lower arms, rack, engine mounts'], ['Role', 'Locates the front axle'], ['Material', 'Cast and welded steel']],
    text: 'The front subframe carries the lower control arms, steering rack and engine mounts, and bolts to the front rails.'
  },
  {
    id: 'front-links', no: 22, name: 'Front control arms', section: 'suspension', also: ['steering'], stage: 6,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.42], w: [0.4, 0.65] }],
    facts: [['Joints', 'Ball joints and rubber bushes'], ['Role', 'Locates the wheel and sets camber'], ['Steering', 'Outer tie rod bolts here']],
    text: 'The arms locate the lower end of each wheel carrier fore-and-aft and sideways, while the tie rod adds steering angle.'
  },
  {
    id: 'front-struts', no: 23, name: 'Front spring struts', section: 'suspension', also: ['steering'], stage: 6,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.62], w: [0.55, 0.8] }],
    facts: [['Type', 'Spring and damper in one'], ['Top mount', 'At the strut tower'], ['Role', 'Locates the wheel from above']],
    text: 'Each strut is a coil spring and damper in one body, locating the wheel from above and smoothing bumps.'
  },
  {
    id: 'rear-springs', no: 24, name: 'Rear springs and dampers', section: 'suspension', also: [], stage: 6,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.42], w: [0.6, 0.8] }],
    facts: [['Type', 'Coil spring and damper'], ['Role', 'Carries load and damps bumps'], ['Mount', 'Between subframe and body']],
    text: 'Coil springs carry the rear body load and the dampers slow the bounce, keeping the tyres on the road.'
  },
  {
    id: 'rear-links', no: 25, name: 'Rear five-link axle', section: 'suspension', also: [], stage: 6,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.7], w: [0.75, 1] }],
    facts: [['Links', '5 per side'], ['Role', 'Locates the wheel in all directions'], ['Camber', 'Changes with load']],
    text: 'Five separate links per side locate each rear wheel, controlling camber and toe as it moves.'
  },
  {
    id: 'exhaust', no: 26, name: 'Exhaust system', section: 'engine', also: [], stage: 7,
    sprung: true, inner: true, moves: [{ v: [0, -1.75, 0], w: [0, 0.45] }],
    facts: [['Layout', 'Two pipes, four tips'], ['Role', 'Carries exhaust gas away'], ['Silencer', 'Reduces noise']],
    text: 'Exhaust gas leaves the turbos and runs under the car through a silencer to four tips at the back.'
  },
  {
    id: 'cooling', no: 27, name: 'Cooling pack', section: 'engine', also: [], stage: 7,
    sprung: true, inner: true, moves: [{ v: [0.0, 0.66, 0], w: [0.3, 0.6] }],
    facts: [['Role', 'Cools engine and charge air'], ['Parts', 'Radiator, intercooler, fans'], ['Position', 'Behind the front bumper']],
    text: 'The cooling pack sits behind the front bumper, with radiators for coolant, the charge-air circuit and oil, and an electric fan that helps at low speed.'
  },
  {
    id: 'front-discs', no: 28, name: 'Front brake discs', section: 'braking', also: [], stage: 7,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.92], w: [0.5, 0.8] }],
    facts: [['Diameter', '380 mm'], ['Caliper', 'Six-piston fixed'], ['Role', 'Slows the front wheels']],
    text: "The front discs are squeezed by fixed six-piston calipers, turning the car's speed into heat at the friction faces."
  },
  {
    id: 'rear-discs', no: 29, name: 'Rear brake discs', section: 'braking', also: [], stage: 7,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.92], w: [0.5, 0.8] }],
    facts: [['Diameter', '370 mm'], ['Caliper', 'Floating'], ['Role', 'Slows the rear wheels']],
    text: 'Rear discs work with floating calipers, which slide slightly so both pads bear on the disc as it wears.'
  },
  {
    id: 'calipers', no: 30, name: 'Brake calipers', section: 'braking', also: [], stage: 7,
    sprung: false, inner: true, moves: [{ v: [0, 0, 0.92], w: [0.5, 0.8] }, { v: [-0.15, 0, 0], vRear: [0.15, 0, 0], w: [0.25, 0.5] }],
    facts: [['Front', 'Six-piston fixed'], ['Rear', 'Floating'], ['Action', 'Clamps pads onto the disc']],
    text: 'Calipers clamp pads against the spinning discs; hydraulic pressure does the clamping, and the reaction slows the car.'
  },
  {
    id: 'console', no: 31, name: 'Centre console and pedals', section: 'interior', also: [], stage: 8,
    sprung: true, inner: true, moves: [{ v: [0, 0.62, 0], w: [0, 0.35] }],
    facts: [['Controls', 'Selector, drive modes, parking brake'], ['Pedals', 'Accelerator and brake'], ['Tunnel', 'Between the front seats']],
    text: 'The centre console holds the selector and driving controls, and the pedals let the driver ask for power and braking.'
  },
  {
    id: 'dashboard', no: 32, name: 'Dashboard and displays', section: 'interior', also: [], stage: 8,
    sprung: true, inner: true, moves: [{ v: [-0.04, 0.9, 0], w: [0.15, 0.5] }],
    facts: [['Displays', 'Driver instrument cluster'], ['Also', 'Central touch screen'], ['Role', 'Shows speed, rpm and settings']],
    text: "One curved glass panel holds the driver's instruments and the central screen, showing speed, engine speed and the car's settings."
  },
  {
    id: 'rear-bench', no: 33, name: 'Rear seats', section: 'interior', also: [], stage: 8,
    sprung: true, inner: true, moves: [{ v: [-0.3, 0.8, 0], w: [0.3, 0.6] }],
    facts: [['Role', 'Carries rear passengers'], ['Restraint', 'Three-point belts'], ['Fold-down', 'Backrest folds for luggage']],
    text: 'The rear bench carries passengers and folds to extend the boot, with belts and head restraints for each place.'
  },
  {
    id: 'steering-wheel', no: 34, name: 'Steering wheel and column', section: 'interior', also: ['steering'], stage: 8,
    sprung: true, inner: true, moves: [{ v: [-0.12, 1.02, 0], w: [0.45, 0.7] }],
    facts: [['Role', 'Steers the car'], ['Controls', 'Audio, cruise, driving modes'], ['Column', 'Collapsible for safety']],
    text: 'The wheel turns the steering column and rack to aim the front wheels, and carries controls for sound and speed.'
  },
  {
    id: 'seats', no: 35, name: 'M sport seats', section: 'interior', also: [], stage: 8,
    sprung: true, inner: true, moves: [{ v: [-0.16, 0.84, 0], w: [0.68, 1] }],
    facts: [['Role', 'Holds driver and passenger'], ['Bolsters', 'Support in corners'], ['Adjust', 'Electric, with memory']],
    text: 'The sport seats hold driver and passenger firmly in place, with side bolsters that support the body in corners.'
  },
  {
    id: 'safety-cell', no: 36, name: 'Safety cell', section: 'chassis', also: [], stage: 9,
    sprung: true, inner: true, moves: [{ v: [0, 1.45, 0], w: [0, 0.35] }],
    facts: [['Role', 'Protects the passenger cell'], ['Parts', 'Bulkhead, sills, roof frame'], ['Crumple', 'Zones front and rear']],
    text: 'The safety cell is the strong cage around the occupants; softer front and rear structures absorb impact energy first.'
  },
  {
    id: 'body-sides', no: 37, name: 'Body sides', section: 'bodywork', also: [], stage: 9,
    sprung: true, inner: false, moves: [{ v: [0, 0, 1.2], w: [0.25, 0.55] }],
    facts: [['Role', 'Forms the outer side panels'], ['Includes', 'Door apertures'], ['Material', 'Steel and aluminium']],
    text: "The side panels form the car's outer skin, set the door openings and carry the creases that shape its sides."
  },
  {
    id: 'rear-window', no: 38, name: 'Rear window', section: 'bodywork', also: [], stage: 9,
    sprung: true, inner: false, moves: [{ v: [-0.5, 1.75, 0], w: [0.5, 0.75] }],
    facts: [['Role', 'Closes the rear of the cabin'], ['Glass', 'Toughened, tinted'], ['Frame', 'Bonded to the roof and shell']],
    text: 'The rear window closes the back of the cabin, letting light in and keeping weather out, and is bonded in place.'
  },
  {
    id: 'windscreen', no: 39, name: 'Windscreen', section: 'bodywork', also: [], stage: 9,
    sprung: true, inner: false, moves: [{ v: [0.55, 1.75, 0], w: [0.6, 0.85] }],
    facts: [['Role', 'Gives the driver a clear view'], ['Glass', 'Laminated'], ['Angle', 'Raked for airflow']],
    text: 'The windscreen is laminated glass, raked to keep the air flowing smoothly and to protect occupants in a crash.'
  },
  {
    id: 'roof', no: 40, name: 'Carbon-fibre roof', section: 'bodywork', also: [], stage: 9,
    sprung: true, inner: false, moves: [{ v: [0, 1.98, 0], w: [0.72, 1] }],
    facts: [['Material', 'Carbon-fibre composite'], ['Role', 'Closes the cabin and saves weight'], ['Benefit', 'Lowers the centre of gravity']],
    text: "The carbon-fibre roof is lighter than steel, so it saves weight high up and helps keep the car's roll low."
  },
  {
    id: 'sills', no: 41, name: 'Side sills', section: 'bodywork', also: [], stage: 10,
    sprung: true, inner: false, moves: [{ v: [0, -0.14, 1.15], w: [0, 0.25] }],
    facts: [['Role', 'Stiffens the floor edges'], ['Position', 'Between the wheels'], ['Also', 'Carries side impact load']],
    text: 'The sills run along the lower doors, stiffening the shell and carrying side-impact loads into the floor structure.'
  },
  {
    id: 'doors', no: 42, name: 'Doors', section: 'bodywork', also: [], stage: 10,
    sprung: true, inner: false, moves: [{ v: [0, 0, 1.62], w: [0.1, 0.4] }],
    facts: [['Hinges', 'Front-hinged'], ['Contents', 'Window, mirror, trim'], ['Lock', 'Central, with latch']],
    text: 'Each door opens to let people in, carries its window and mirror, and locks into the shell to keep the cabin sealed.'
  },
  {
    id: 'front-wings', no: 43, name: 'Front wings', section: 'bodywork', also: [], stage: 10,
    sprung: true, inner: false, moves: [{ v: [0.06, 0, 1.24], w: [0.3, 0.6] }],
    facts: [['Role', 'Covers the front wheels'], ['Aperture', 'Wheel arch'], ['Also', 'Carries the headlight edge']],
    text: 'The front wings wrap the front wheels and carry the arches that let them turn, while shaping the air along the sides.'
  },
  {
    id: 'bootlid', no: 44, name: 'Boot lid and spoiler', section: 'bodywork', also: [], stage: 10,
    sprung: true, inner: false, moves: [{ v: [-0.55, 0.85, 0], w: [0.5, 0.8] }],
    facts: [['Role', 'Closes the luggage opening'], ['Spoiler', 'Helps settle the rear at speed'], ['Hinge', 'Rear-hinged']],
    text: 'The boot lid closes the luggage area, and the spoiler on its edge helps settle the rear of the car at speed.'
  },
  {
    id: 'bonnet', no: 45, name: 'Aluminium bonnet', section: 'bodywork', also: [], stage: 10,
    sprung: true, inner: false, moves: [{ v: [0.4, 1.35, 0], w: [0.65, 1] }],
    facts: [['Material', 'Aluminium'], ['Role', 'Closes the engine bay'], ['Benefit', 'Keeps weight off the front axle']],
    text: 'The bonnet is pressed from aluminium to keep weight off the front axle, and closes the engine bay.'
  },
  {
    id: 'tail-lights', no: 46, name: 'Tail lights', section: 'bodywork', also: [], stage: 11,
    sprung: true, inner: false, moves: [{ v: [-0.42, 0.12, 0.1], w: [0, 0.3] }],
    facts: [['Role', 'Shows braking and presence'], ['Type', 'LED'], ['Position', 'Rear corners']],
    text: "The tail lights mark the car's width at night and brighten when the driver brakes."
  },
  {
    id: 'headlights', no: 47, name: 'Headlights', section: 'bodywork', also: [], stage: 11,
    sprung: true, inner: false, moves: [{ v: [0.46, 0.12, 0.1], w: [0.1, 0.4] }],
    facts: [['Type', 'LED'], ['Role', 'Lights the road ahead'], ['Also', "Signals the car's width"]],
    text: "The headlights light the road ahead and mark the front corners of the car, with daytime running lights."
  },
  {
    id: 'rear-bumper', no: 48, name: 'Rear bumper and diffuser', section: 'bodywork', also: [], stage: 11,
    sprung: true, inner: false, moves: [{ v: [-0.98, 0, 0], w: [0.35, 0.7] }],
    facts: [['Role', 'Protects the rear and shapes airflow'], ['Diffuser', 'Smooths air under the car'], ['Exhaust', 'Holds the four tips']],
    text: 'The rear bumper protects the body and carries a diffuser that smooths the air leaving from under the car.'
  },
  {
    id: 'front-bumper', no: 49, name: 'Front bumper and splitter', section: 'bodywork', also: [], stage: 11,
    sprung: true, inner: false, moves: [{ v: [1.0, 0, 0], w: [0.45, 0.8] }],
    facts: [['Role', 'Protects the front and feeds air'], ['Splitter', 'Guides air under the car'], ['Openings', 'Cool the brakes and radiator']],
    text: 'The front bumper feeds air to the radiators and brakes, and its splitter guides that air neatly under the car.'
  },
  {
    id: 'grille', no: 50, name: 'Kidney grille', section: 'bodywork', also: [], stage: 11,
    sprung: true, inner: false, moves: [{ v: [1.38, 0, 0], w: [0.7, 1] }],
    facts: [['Role', 'Feeds cooling air'], ['Shape', 'Twin kidney'], ['Position', 'Centre of the nose']],
    text: "The twin kidney grilles admit cooling air to the radiator and mark the centre of the car's nose."
  },
  {
    id: 'front-wheels', no: 51, name: 'Front wheels', section: 'suspension', also: ['steering', 'braking'], stage: 12,
    sprung: false, inner: false, moves: [{ v: [0, 0, 2.05], w: [0, 0.65] }],
    facts: [['Tyres', '275/35 R19'], ['Track', '1,617 mm'], ['Rim', '19-inch']],
    text: 'The front wheels steer the car and do most of the braking, on 19-inch rims with low-profile tyres.'
  },
  {
    id: 'rear-wheels', no: 52, name: 'Rear wheels', section: 'suspension', also: ['braking', 'transmission'], stage: 12,
    sprung: false, inner: false, moves: [{ v: [0, 0, 2.05], w: [0.25, 0.9] }],
    facts: [['Tyres', '285/30 R20'], ['Rim', '20-inch'], ['Drive', 'Rear wheels receive the drive']],
    text: "The rear wheels put the engine's drive down to the road, on 20-inch rims with wider tyres than the front."
  }
];

export const CATALOG_BY_ID = new Map(CATALOG.map((c) => [c.id, c]));

export const SECTIONS = [
  {
    id: 'chassis', no: '01', name: 'Chassis', title: 'The rigid base of the car',
    text: 'The floor, subframes and safety cell form a stiff shell. Springs and dampers connect it to the wheels, so the body stays level while the tyres follow the road.',
    points: ['Wheelbase 2,857 mm', 'Front track 1,617 mm', 'Rear track 1,605 mm'],
    parts: ['floor', 'rear-subframe', 'front-subframe', 'safety-cell'],
    xray: [], ghost: false, view: { az: 40, el: 28 }, demo: 'load',
    demoText: 'Braking and accelerating shift load between the axles.'
  },
  {
    id: 'engine', no: '02', name: 'Engine', title: 'Six cylinders working together',
    text: 'Air is compressed by two turbochargers, and fuel is injected directly into each cylinder. The pistons push the crank, which turns twice per cycle, while the head, camshafts and coils time each cylinder.',
    points: ['2,993 cm³ inline six', '375 kW (510 PS) at 6,250 rpm', '650 Nm from 2,750 rpm'],
    parts: ['crankshaft', 'engine-block', 'pistons', 'sump', 'cylinder-head', 'valvetrain', 'cam-cover', 'turbochargers', 'intake', 'accessories', 'exhaust', 'cooling'],
    xray: ['engine-block', 'cylinder-head', 'cam-cover'], ghost: false, view: { az: 48, el: 22 }, demo: 'engine',
    frame: ['engine-block', 'cylinder-head', 'cam-cover', 'turbochargers', 'sump', 'intake', 'accessories'],
    demoText: 'Engine speed sweeps from 900 to 6,500 rpm.'
  },
  {
    id: 'transmission', no: '03', name: 'Transmission', title: 'Eight gears, one output',
    text: 'The torque converter couples engine to gearbox. Planetary gearsets and shift elements give eight forward ratios, and the differential splits drive to the rear wheels.',
    points: ['Eight forward gears', 'Ratios 5.000 to 0.640', 'Final drive 3.154:1'],
    parts: ['torque-converter', 'gear-train', 'gearbox-casing', 'mechatronics', 'differential', 'half-shafts', 'propshaft', 'rear-wheels'],
    xray: ['gearbox-casing'], ghost: true, view: { az: 125, el: 20 }, demo: 'gears',
    frame: ['torque-converter', 'gear-train', 'gearbox-casing', 'differential', 'propshaft', 'half-shafts', 'rear-wheels'],
    demoText: 'All eight forward gears are selected in turn.'
  },
  {
    id: 'suspension', no: '04', name: 'Suspension', title: 'Wheels that follow the road',
    text: 'Links, arms and struts locate each wheel and let it move up and down. Springs carry the load, dampers slow the bounce, and the tyres keep their grip.',
    points: ['Struts and links locate each wheel', 'Coil springs carry the load', 'Dampers slow the bounce'],
    parts: ['rear-subframe', 'steering-rack', 'front-subframe', 'front-links', 'front-struts', 'rear-springs', 'rear-links', 'front-wheels', 'rear-wheels'],
    xray: [], ghost: false, view: { az: 38, el: 16 }, demo: 'bump',
    demoText: 'The body bounces over a bump while springs and dampers work.'
  },
  {
    id: 'braking', no: '05', name: 'Braking', title: 'Turning speed into heat',
    text: "Pressing the pedal pushes fluid to each wheel. Calipers clamp pads onto spinning discs, and friction turns the car's speed into heat.",
    points: ['Front discs 380 mm', 'Rear discs 370 mm', 'Six-piston fixed front calipers'],
    parts: ['front-discs', 'rear-discs', 'calipers', 'front-wheels', 'rear-wheels'],
    xray: ['front-wheels', 'rear-wheels'], ghost: false, view: { az: 60, el: 18 }, demo: 'brake',
    demoText: 'Repeated stops heat the discs, showing how brakes build temperature.'
  },
  {
    id: 'steering', no: '06', name: 'Steering', title: 'Aiming the front wheels',
    text: 'The wheel turns a pinion on a rack. Tie rods push the front wheels left and right, and the steering wheel turns about 15 times as far as the road wheels.',
    points: ['Ratio about 15.0:1', 'Rack and pinion', 'Tie rods steer the front wheels'],
    parts: ['steering-rack', 'front-links', 'front-struts', 'steering-wheel', 'front-wheels'],
    xray: ['front-wheels'], ghost: false, view: { az: 20, el: 34 }, demo: 'steer',
    frame: ['steering-rack', 'steering-wheel', 'front-wheels', 'front-struts'],
    demoText: 'The wheel turns lock to lock, steering the front wheels.'
  },
  {
    id: 'interior', no: '07', name: 'Interior', title: 'The space around the driver',
    text: 'Seats hold the driver and passenger, the dashboard shows speed and engine speed, and the controls ask the car for power, braking and steering.',
    points: ['M sport seats', 'Driver instruments and central screen', 'Centre console with selector'],
    parts: ['console', 'dashboard', 'rear-bench', 'steering-wheel', 'seats'],
    xray: [], ghost: false, view: { az: 215, el: 38 }, demo: 'cabin',
    demoText: 'Steering wheel, pedals and displays follow the drive.'
  },
  {
    id: 'bodywork', no: '08', name: 'Bodywork', title: 'Shaping the air around the car',
    text: 'Painted panels close the shell and shape the air around the car. The roof, glass and bumpers form one smooth surface that keeps drag low.',
    points: ['Carbon-fibre roof', 'Drag coefficient about 0.34', 'Length 4,794 mm'],
    parts: ['body-sides', 'rear-window', 'windscreen', 'roof', 'sills', 'doors', 'front-wings', 'bootlid', 'bonnet', 'tail-lights', 'headlights', 'rear-bumper', 'front-bumper', 'grille'],
    xray: [], ghost: false, view: { az: 38, el: 14 }, demo: 'air',
    demoText: 'Air streams over the closed body. Warmer colours mark where it speeds up.'
  }
];

// The stage currently being worked on: smallest k with p <= at (0 at p = 0).
export function stageAt(p) {
  const t = Math.min(Math.max(p, 0), 1);
  if (Number.isNaN(t)) return 0;
  for (const s of STAGES) if (t <= s.at) return s.k;
  return STAGES[STAGES.length - 1].k;
}
