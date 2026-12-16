# PCB layout checks

| Area | Evidence to look for |
|---|---|
| Footprints and connections | Trace schematic pin references to pad numbers and board nets. Review polarities, mechanical holes, package pin orientation, assembly variants and connectors against the actual footprint and design. |
| Power and decoupling | Trace supply pin to capacitor and return. Check the routed length, changes of layer, ground vias and narrow copper sections. Where the circuit is a switching supply, inspect the input hot loop, switch node, feedback pickup and output path. |
| Signal routing and return | Group clocks, USB differential pairs and other critical interfaces by actual use. Inspect layers, neighboring reference copper, pair routing, transitions and stubs. Quantitative impedance or timing needs the interface limits and stackup. |
| Protection and isolation | Check routing from exposed connectors to protection components and the return path. Use applicable design or product constraints when judging spacing. |
| Copper and heat | Measure the narrowest sections and identify simultaneous current paths. Load, copper thickness, board stack and cooling evidence determine whether current and temperature targets can be verified. |
| Fabrication and assembly | Review board outline, copper-to-edge, drills, courtyards and other configured constraints. Compare with fabricator limits only when those limits are provided. |

Record the affected network and board side, the relevant footprint or object ID, and the observed connection or measurement. If the geometric model lacks needed information, inspect the corresponding board area. Record simulation, compliance and physical validation as outstanding when they require inputs or measurements outside the review.
