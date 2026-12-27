-- Launch catalogue. Every row here is a starting point, editable in Admin > Services.

update public.service_categories set slug = 'outdoor-cleaning', name = 'Outdoor cleaning', kind = null, icon = 'sparkles', sort_order = 10,
  description = 'Bins, windows, gutters, driveways and everything the weather gets to first.' where slug = 'bin-cleaning';
update public.service_products set category_id = (select id from public.service_categories where slug = 'outdoor-cleaning')
  where slug in ('gutter-clearing', 'driveway-cleaning');
delete from public.service_categories where slug in ('gutters', 'driveways');
insert into public.service_categories (slug, name, icon, sort_order, description) values
  ('garden-services', 'Garden services', 'leaf', 20, 'Lawns, hedges and borders kept in shape through the seasons.'),
  ('home-cleaning', 'Home cleaning', 'home', 30, 'Regular cleans, deep cleans and the jobs you never get round to.'),
  ('home-maintenance', 'Home maintenance', 'wrench', 40, 'Small repairs, flat-packs and odd jobs around the house.'),
  ('other-services', 'Other household services', 'grid', 50, 'More household errands, added as local partners join.')
on conflict (slug) do nothing;

update public.service_products set name = 'Wheelie bin cleaning', booking_type = 'recurring', fulfilment = 'route', pricing_source = 'partner', unit_label = 'bin',
  included_units = 1, featured = true, sort_order = 10, cancel_cutoff_hours = null, image_url = '/services/bins.svg',
  short_description = 'Washed, sanitised and deodorised after collection day.',
  description = 'Your bins washed inside and out, sanitised and left where they were, on a regular round after collection day.',
  includes = '{"Inside and outside wash","Sanitised and deodorised","Photo after every clean"}', excludes = '{"Removing rubbish left in the bin"}'
 where slug = 'wheelie-bin-clean';
update public.service_products set booking_type = 'one_off', pricing_source = 'platform', featured = true, sort_order = 30, lead_days = 3, image_url = '/services/gutters.svg',
  short_description = 'Leaves and debris cleared, downpipes checked.',
  includes = '{"Gutters cleared front and rear","Downpipes checked for blockages","Before and after photo"}', excludes = '{"Gutter repairs or replacement"}'
 where slug = 'gutter-clearing';
update public.service_products set booking_type = 'one_off', pricing_source = 'platform', sort_order = 40, lead_days = 3, image_url = '/services/driveway.svg',
  short_description = 'Pressure washed to lift moss, algae and stains.',
  includes = '{"Pressure wash","Moss and weeds lifted","Before and after photo"}', excludes = '{"Re-sanding and sealing"}'
 where slug = 'driveway-cleaning';

insert into public.service_products (category_id, slug, name, short_description, description, kind, booking_type, pricing_source, distribution, unit_label,
  included_units, requires_photo, featured, sort_order, lead_days, image_url, includes, excludes)
select c.id, v.slug, v.name, v.short, v.descr, 'one_off', v.booking, v.source, v.dist, v.unit, v.incl, v.photo, v.featured, v.sort, v.lead, v.img, v.inc, v.exc
from (values
  ('outdoor-cleaning', 'window-cleaning', 'Window cleaning', 'Outside windows, frames and sills.', 'Outside windows cleaned with frames and sills wiped down. Book once, or keep them clear on a regular round.', 'both', 'partner', 'first_to_accept', null, 1, true, true, 20, 2, '/services/windows.svg', array['Outside glass','Frames and sills'], array['Inside windows','Conservatory roofs']),
  ('outdoor-cleaning', 'patio-cleaning', 'Patio cleaning', 'Slabs and paving brought back up.', 'Patios and paving pressure washed to remove moss, algae and ingrained dirt.', 'one_off', 'partner', 'first_to_accept', null, 1, true, false, 50, 3, '/services/driveway.svg', array['Pressure wash','Surface weeds removed'], array['Re-pointing','Sealing']),
  ('outdoor-cleaning', 'pressure-washing', 'Pressure washing', 'Paths, steps, walls and decking.', 'Pressure washing for paths, steps, walls, decking and other hard surfaces.', 'one_off', 'partner', 'first_to_accept', null, 1, true, false, 60, 3, '/services/driveway.svg', array['Pressure wash of the areas you describe'], array['Painted or damaged surfaces']),
  ('outdoor-cleaning', 'exterior-house-cleaning', 'Exterior house cleaning', 'Render, cladding, fascias and soffits.', 'Low-pressure cleaning for render, cladding, fascias and soffits.', 'one_off', 'partner', 'first_to_accept', null, 1, true, false, 70, 5, '/services/house.svg', array['Low-pressure wash','Fascias and soffits'], array['Painting or repairs']),
  ('garden-services', 'lawn-mowing', 'Lawn mowing', 'Cut, edged and tidied away.', 'Your lawn cut and edged, with clippings tidied away. One visit, or a regular cut through the season.', 'both', 'platform', 'first_to_accept', null, 1, true, true, 10, 2, '/services/lawn.svg', array['Mow and edge','Paths swept'], array['Taking garden waste away, unless you ask for it']),
  ('garden-services', 'hedge-trimming', 'Hedge trimming', 'Neat lines, front and back.', 'Hedges trimmed and shaped, with cuttings gathered up.', 'one_off', 'partner', 'first_to_accept', null, 1, true, false, 20, 3, '/services/garden.svg', array['Trim and shape','Cuttings gathered'], array['Tree work']),
  ('garden-services', 'weeding', 'Weeding', 'Beds, borders and paths cleared.', 'Beds, borders and paths weeded by hand.', 'both', 'partner', 'first_to_accept', 'hour', 1, true, false, 30, 2, '/services/garden.svg', array['Hand weeding'], array['Chemical treatment']),
  ('garden-services', 'garden-tidy-up', 'Garden tidy-up', 'A reset for an overgrown garden.', 'A one-off tidy for a garden that has got away from you.', 'one_off', 'partner', 'first_to_accept', 'hour', 2, true, true, 40, 3, '/services/garden.svg', array['Cutting back','Weeding','General tidy'], array['Tree work','Skip hire']),
  ('garden-services', 'regular-garden-maintenance', 'Regular garden maintenance', 'The same gardener, visit after visit.', 'Mowing, weeding, pruning and seasonal jobs on a regular visit.', 'recurring', 'partner', 'first_to_accept', 'hour', 1, true, false, 50, 3, '/services/garden.svg', array['Mowing and edging','Weeding and pruning'], array['Landscaping']),
  ('garden-services', 'seasonal-garden-maintenance', 'Seasonal garden maintenance', 'A visit at the start of each season.', 'Cutting back, clearing and preparing the garden for the season ahead.', 'both', 'partner', 'first_to_accept', 'hour', 2, true, false, 60, 3, '/services/garden.svg', array['Seasonal cut-back','Leaf clearing'], array['Planting materials']),
  ('home-cleaning', 'domestic-cleaning', 'Regular domestic cleaning', 'Kitchen, bathrooms, floors and surfaces.', 'A regular clean of your kitchen, bathrooms, living areas and bedrooms.', 'both', 'partner', 'first_to_accept', 'hour', 2, false, true, 10, 2, '/services/home.svg', array['Kitchen and bathrooms','Dusting and floors'], array['Inside ovens','Carpet washing']),
  ('home-cleaning', 'deep-cleaning', 'Deep cleaning', 'Top to bottom, behind and underneath.', 'A detailed clean for the whole home, including the places a regular clean leaves.', 'one_off', 'partner', 'first_to_accept', 'hour', 4, false, false, 20, 3, '/services/home.svg', array['Skirting, doors and switches','Limescale removal'], array['Inside ovens, unless agreed']),
  ('home-cleaning', 'oven-cleaning', 'Oven cleaning', 'Racks, glass and hob, degreased.', 'Your oven, racks, door glass and hob cleaned and degreased.', 'one_off', 'partner', 'first_to_accept', null, 1, true, true, 30, 2, '/services/oven.svg', array['Oven, racks and door glass','Hob'], array['Repairs']),
  ('home-cleaning', 'carpet-cleaning', 'Carpet cleaning', 'Hot-water extraction, room by room.', 'Carpets cleaned room by room to lift dirt and marks.', 'one_off', 'partner', 'first_to_accept', 'room', 1, false, false, 40, 3, '/services/home.svg', array['Pre-treatment of marks','Hot-water extraction'], array['Moving heavy furniture']),
  ('home-cleaning', 'end-of-tenancy-cleaning', 'End-of-tenancy cleaning', 'Ready for check-out day.', 'A full clean of an empty property at the end of a tenancy.', 'one_off', 'partner', 'first_to_accept', 'bedroom', 1, true, false, 50, 5, '/services/home.svg', array['Kitchen including appliances','Bathrooms','All rooms'], array['Carpet washing','Removing belongings']),
  ('home-maintenance', 'handyman', 'Handyman', 'The list on the fridge, done.', 'An experienced pair of hands for the small jobs: shelves, handles, sealant, blinds and more.', 'one_off', 'partner', 'first_to_accept', 'hour', 1, false, true, 10, 2, '/services/repairs.svg', array['Labour','Basic tools'], array['Gas work','Electrical work beyond like-for-like fittings']),
  ('home-maintenance', 'furniture-assembly', 'Furniture assembly', 'Flat-packs built, packaging flattened.', 'Flat-pack furniture assembled and put where you want it.', 'one_off', 'partner', 'first_to_accept', 'item', 1, true, false, 20, 2, '/services/repairs.svg', array['Assembly','Packaging flattened'], array['Collecting furniture']),
  ('home-maintenance', 'minor-repairs', 'Minor household repairs', 'Drips, doors, plaster and paint.', 'Small repairs around the home, such as sticking doors, dripping taps and patching plaster.', 'one_off', 'partner', 'first_to_accept', 'hour', 1, true, false, 30, 2, '/services/repairs.svg', array['Labour','Small fixings'], array['Gas work','Major plumbing or electrics']),
  ('home-maintenance', 'property-maintenance', 'General property maintenance', 'Regular upkeep for a home or a let.', 'A regular visit to keep on top of the upkeep of your home or rental property.', 'both', 'partner', 'first_to_accept', 'hour', 2, true, false, 40, 3, '/services/repairs.svg', array['Labour','Visit notes'], array['Materials','Gas work'])
) v(cat, slug, name, short, descr, booking, source, dist, unit, incl, photo, featured, sort, lead, img, inc, exc)
join public.service_categories c on c.slug = v.cat on conflict (slug) do nothing;

insert into public.pricing_rules (product_id, one_off_price_pence, effective_from)
select id, 2500, date '2026-01-01' from public.service_products where slug = 'lawn-mowing' on conflict do nothing;

insert into public.service_frequencies (product_id, label, interval_days, price_bps, sort_order)
select p.id, v.label, v.days, v.bps, v.days from (values
  ('wheelie-bin-clean', 'Every 4 weeks', 28, 10000), ('wheelie-bin-clean', 'Every 8 weeks', 56, 11500),
  ('window-cleaning', 'Every 4 weeks', 28, 9000), ('window-cleaning', 'Every 8 weeks', 56, 10000),
  ('lawn-mowing', 'Weekly', 7, 8000), ('lawn-mowing', 'Every 2 weeks', 14, 9000), ('lawn-mowing', 'Every 4 weeks', 28, 10000),
  ('weeding', 'Every 2 weeks', 14, 10000), ('weeding', 'Every 4 weeks', 28, 10000),
  ('regular-garden-maintenance', 'Weekly', 7, 10000), ('regular-garden-maintenance', 'Every 2 weeks', 14, 10000), ('regular-garden-maintenance', 'Every 4 weeks', 28, 10000),
  ('seasonal-garden-maintenance', 'Every 13 weeks', 91, 10000),
  ('domestic-cleaning', 'Weekly', 7, 9500), ('domestic-cleaning', 'Every 2 weeks', 14, 10000), ('domestic-cleaning', 'Every 4 weeks', 28, 10500),
  ('property-maintenance', 'Every 4 weeks', 28, 10000), ('property-maintenance', 'Every 13 weeks', 91, 10000)
) v(slug, label, days, bps) join public.service_products p on p.slug = v.slug on conflict do nothing;

insert into public.service_questions (product_id, key, label, help, kind, options, required, min_value, max_value, price_role, sort_order)
select p.id, v.key, v.label, v.help, v.kind, v.options::jsonb, v.req, v.lo, v.hi, v.role, v.sort
from (values
  ('wheelie-bin-clean', 'bins', 'How many bins?', null, 'number', '[]', true, 1, 10, 'quantity', 10),
  ('wheelie-bin-clean', 'bin_types', 'Which bins are they?', null, 'multiselect', '[{"value":"general","label":"General waste"},{"value":"recycling","label":"Recycling"},{"value":"garden","label":"Garden waste"},{"value":"food","label":"Food waste"}]', false, null, null, 'none', 20),
  ('wheelie-bin-clean', 'collection_day', 'What day is your council collection?', 'We aim to clean after the bins have been emptied.', 'select', '[{"value":"mon","label":"Monday"},{"value":"tue","label":"Tuesday"},{"value":"wed","label":"Wednesday"},{"value":"thu","label":"Thursday"},{"value":"fri","label":"Friday"},{"value":"unsure","label":"Not sure"}]', true, null, null, 'none', 30),
  ('window-cleaning', 'property', 'What kind of home is it?', null, 'select', '[{"value":"flat","label":"Flat or 1 bed","price_bps":8000},{"value":"small","label":"2 to 3 bed house","price_bps":10000},{"value":"large","label":"4 bed house","price_bps":13000},{"value":"xl","label":"5 beds or more","price_bps":16000}]', true, null, null, 'multiplier', 10),
  ('window-cleaning', 'extras', 'Anything else to include?', 'Your partner will confirm these are possible.', 'multiselect', '[{"value":"conservatory","label":"Conservatory sides"},{"value":"velux","label":"Roof windows"}]', false, null, null, 'none', 20),
  ('window-cleaning', 'rear_access', 'Can we reach the back from outside?', null, 'boolean', '[]', true, null, null, 'none', 30),
  ('gutter-clearing', 'property', 'Property type', null, 'select', '[{"value":"terraced","label":"Terraced","price_bps":10000},{"value":"semi","label":"Semi-detached","price_bps":11000},{"value":"detached","label":"Detached","price_bps":14000},{"value":"bungalow","label":"Bungalow","price_bps":9000}]', true, null, null, 'multiplier', 10),
  ('gutter-clearing', 'storeys', 'How many storeys?', null, 'select', '[{"value":"1","label":"One","price_bps":10000},{"value":"2","label":"Two","price_bps":10000},{"value":"3","label":"Three or more","price_bps":14000}]', true, null, null, 'multiplier', 20),
  ('gutter-clearing', 'side', 'Front, rear or both?', null, 'select', '[{"value":"both","label":"Front and rear","price_bps":10000},{"value":"front","label":"Front only","price_bps":7000},{"value":"rear","label":"Rear only","price_bps":7000}]', true, null, null, 'multiplier', 30),
  ('gutter-clearing', 'access', 'Any access issues?', 'For example a conservatory below the gutter or a locked side gate.', 'textarea', '[]', false, null, null, 'none', 40),
  ('gutter-clearing', 'photos', 'Photos, if you have them', null, 'photo', '[]', false, null, null, 'none', 50),
  ('driveway-cleaning', 'size', 'How big is the driveway?', null, 'select', '[{"value":"one","label":"One car","price_bps":10000},{"value":"two","label":"Two cars","price_bps":14000},{"value":"more","label":"Three cars or more","price_bps":19000}]', true, null, null, 'multiplier', 10),
  ('driveway-cleaning', 'surface', 'What is it made of?', null, 'select', '[{"value":"block","label":"Block paving"},{"value":"tarmac","label":"Tarmac"},{"value":"concrete","label":"Concrete"},{"value":"other","label":"Something else"}]', true, null, null, 'none', 20),
  ('driveway-cleaning', 'tap', 'Is there an outside tap?', null, 'boolean', '[]', true, null, null, 'none', 30),
  ('patio-cleaning', 'size', 'Approximate size', null, 'select', '[{"value":"small","label":"Small (up to 15 m²)","price_bps":10000},{"value":"medium","label":"Medium (15 to 30 m²)","price_bps":14000},{"value":"large","label":"Large (over 30 m²)","price_bps":20000}]', true, null, null, 'multiplier', 10),
  ('patio-cleaning', 'photos', 'Photos', null, 'photo', '[]', false, null, null, 'none', 20),
  ('pressure-washing', 'size', 'Approximate size', null, 'select', '[{"value":"small","label":"Small (up to 15 m²)","price_bps":10000},{"value":"medium","label":"Medium (15 to 30 m²)","price_bps":14000},{"value":"large","label":"Large (over 30 m²)","price_bps":20000}]', true, null, null, 'multiplier', 10),
  ('pressure-washing', 'description', 'What needs washing?', null, 'textarea', '[]', true, null, null, 'none', 20),
  ('exterior-house-cleaning', 'property', 'Property type', null, 'select', '[{"value":"terraced","label":"Terraced","price_bps":10000},{"value":"semi","label":"Semi-detached","price_bps":13000},{"value":"detached","label":"Detached","price_bps":17000}]', true, null, null, 'multiplier', 10),
  ('exterior-house-cleaning', 'photos', 'Photos', null, 'photo', '[]', true, null, null, 'none', 20),
  ('lawn-mowing', 'size', 'Roughly how big is the lawn?', null, 'select', '[{"value":"small","label":"Small (up to 50 m²)","price_bps":10000},{"value":"medium","label":"Medium (50 to 150 m²)","price_bps":13000},{"value":"large","label":"Large (over 150 m²)","price_bps":18000}]', true, null, null, 'multiplier', 10),
  ('lawn-mowing', 'areas', 'Which lawns?', null, 'select', '[{"value":"front","label":"Front"},{"value":"rear","label":"Rear"},{"value":"both","label":"Front and rear"}]', true, null, null, 'none', 20),
  ('lawn-mowing', 'condition', 'What state is the grass in?', null, 'select', '[{"value":"kept","label":"Cut recently","price_bps":10000},{"value":"long","label":"Long, over a month","price_bps":12000},{"value":"overgrown","label":"Very overgrown","price_bps":16000}]', true, null, null, 'multiplier', 30),
  ('lawn-mowing', 'waste', 'What should happen to the clippings?', null, 'select', '[{"value":"brown_bin","label":"Put them in my garden bin","price_bps":10000},{"value":"remove","label":"Take them away","price_bps":11500}]', true, null, null, 'multiplier', 40),
  ('hedge-trimming', 'length', 'Total length of hedge', null, 'select', '[{"value":"short","label":"Up to 5 m","price_bps":10000},{"value":"medium","label":"5 to 15 m","price_bps":16000},{"value":"long","label":"Over 15 m","price_bps":24000}]', true, null, null, 'multiplier', 10),
  ('hedge-trimming', 'height', 'How tall is it?', null, 'select', '[{"value":"low","label":"Up to 2 m","price_bps":10000},{"value":"tall","label":"2 to 3 m","price_bps":13000}]', true, null, null, 'multiplier', 20),
  ('hedge-trimming', 'photos', 'Photos', null, 'photo', '[]', false, null, null, 'none', 30),
  ('weeding', 'hours', 'How many hours?', null, 'number', '[]', true, 1, 8, 'quantity', 10),
  ('weeding', 'description', 'What needs doing?', null, 'textarea', '[]', true, null, null, 'none', 20),
  ('garden-tidy-up', 'hours', 'How many hours?', 'Two hours is the minimum.', 'number', '[]', true, 2, 8, 'quantity', 10),
  ('garden-tidy-up', 'description', 'What needs doing?', null, 'textarea', '[]', true, null, null, 'none', 20),
  ('garden-tidy-up', 'photos', 'Photos', null, 'photo', '[]', false, null, null, 'none', 30),
  ('regular-garden-maintenance', 'hours', 'Hours per visit', null, 'number', '[]', true, 1, 8, 'quantity', 10),
  ('regular-garden-maintenance', 'description', 'Tell us about the garden', null, 'textarea', '[]', true, null, null, 'none', 20),
  ('seasonal-garden-maintenance', 'hours', 'Hours per visit', 'Two hours is the minimum.', 'number', '[]', true, 2, 8, 'quantity', 10),
  ('seasonal-garden-maintenance', 'description', 'Tell us about the garden', null, 'textarea', '[]', false, null, null, 'none', 20),
  ('domestic-cleaning', 'hours', 'How many hours?', 'Most 2-bed homes need 2 to 3 hours.', 'number', '[]', true, 2, 8, 'quantity', 10),
  ('domestic-cleaning', 'bedrooms', 'Bedrooms', null, 'number', '[]', true, 0, 10, 'none', 20),
  ('domestic-cleaning', 'bathrooms', 'Bathrooms', null, 'number', '[]', true, 1, 10, 'none', 30),
  ('domestic-cleaning', 'supplies', 'Who provides the cleaning products?', null, 'select', '[{"value":"me","label":"I will"},{"value":"partner","label":"The cleaner"}]', true, null, null, 'none', 40),
  ('domestic-cleaning', 'pets', 'Any pets?', null, 'boolean', '[]', true, null, null, 'none', 50),
  ('domestic-cleaning', 'requests', 'Anything particular?', null, 'textarea', '[]', false, null, null, 'none', 60),
  ('deep-cleaning', 'hours', 'How many hours?', 'Four hours is the minimum.', 'number', '[]', true, 4, 10, 'quantity', 10),
  ('deep-cleaning', 'bedrooms', 'Bedrooms', null, 'number', '[]', true, 0, 10, 'none', 20),
  ('deep-cleaning', 'requests', 'Which areas matter most?', null, 'textarea', '[]', false, null, null, 'none', 30),
  ('oven-cleaning', 'oven', 'What kind of oven?', null, 'select', '[{"value":"single","label":"Single","price_bps":10000},{"value":"double","label":"Double","price_bps":13000},{"value":"range","label":"Range cooker","price_bps":17000}]', true, null, null, 'multiplier', 10),
  ('carpet-cleaning', 'rooms', 'How many rooms?', 'Count stairs as one room.', 'number', '[]', true, 1, 10, 'quantity', 10),
  ('end-of-tenancy-cleaning', 'bedrooms', 'Bedrooms', null, 'number', '[]', true, 1, 6, 'quantity', 10),
  ('end-of-tenancy-cleaning', 'furnished', 'Is it furnished?', null, 'boolean', '[]', true, null, null, 'none', 20),
  ('handyman', 'hours', 'Estimated hours', 'Not sure? Choose 1 and your partner will tell you if it needs longer.', 'number', '[]', true, 1, 8, 'quantity', 10),
  ('handyman', 'description', 'What needs doing?', null, 'textarea', '[]', true, null, null, 'none', 20),
  ('handyman', 'materials', 'Do you have the materials?', null, 'select', '[{"value":"yes","label":"Yes"},{"value":"no","label":"No, please advise"},{"value":"na","label":"None needed"}]', true, null, null, 'none', 30),
  ('handyman', 'photos', 'Photos of the job', null, 'photo', '[]', false, null, null, 'none', 40),
  ('furniture-assembly', 'items', 'How many items?', null, 'number', '[]', true, 1, 12, 'quantity', 10),
  ('furniture-assembly', 'description', 'What are they?', 'Brand and model help.', 'textarea', '[]', true, null, null, 'none', 20),
  ('minor-repairs', 'hours', 'Estimated hours', null, 'number', '[]', true, 1, 8, 'quantity', 10),
  ('minor-repairs', 'description', 'What needs repairing?', null, 'textarea', '[]', true, null, null, 'none', 20),
  ('minor-repairs', 'photos', 'Photos', null, 'photo', '[]', false, null, null, 'none', 30),
  ('property-maintenance', 'hours', 'Hours per visit', null, 'number', '[]', true, 2, 8, 'quantity', 10),
  ('property-maintenance', 'description', 'What should each visit cover?', null, 'textarea', '[]', true, null, null, 'none', 20)
) v(slug, key, label, help, kind, options, req, lo, hi, role, sort)
join public.service_products p on p.slug = v.slug on conflict do nothing;

insert into public.category_requirements (category_id, requirement_key)
select c.id, v.key from (values ('outdoor-cleaning', 'public_liability'), ('garden-services', 'public_liability'), ('home-maintenance', 'public_liability'),
  ('home-cleaning', 'public_liability'), ('home-cleaning', 'dbs_basic')) v(slug, key)
join public.service_categories c on c.slug = v.slug on conflict do nothing;
insert into public.product_requirements (product_id, requirement_key)
select p.id, v.key from (values ('garden-tidy-up', 'waste_carrier')) v(slug, key)
join public.service_products p on p.slug = v.slug on conflict do nothing;

-- North East launch regions. Districts straddle council boundaries, so treat these as planning groups.
insert into public.regions (slug, name, districts, status, sort_order) values
  ('sunderland', 'Sunderland', '{SR1,SR2,SR3,SR4,SR5,SR6,DH4,DH5}', 'live', 10),
  ('durham', 'Durham', '{DH1,DH2,DH3,DH6,DH7,DH8,DH9,SR7,SR8}', 'live', 20),
  ('newcastle', 'Newcastle', '{NE1,NE2,NE3,NE4,NE5,NE6,NE7,NE13,NE15,NE18,NE20}', 'live', 30),
  ('gateshead', 'Gateshead', '{NE8,NE9,NE10,NE11,NE16,NE17,NE21,NE39,NE40}', 'live', 40),
  ('south-tyneside', 'South Tyneside', '{NE31,NE32,NE33,NE34,NE35,NE36}', 'live', 50),
  ('north-tyneside', 'North Tyneside', '{NE12,NE23,NE25,NE26,NE27,NE28,NE29,NE30}', 'live', 60)
on conflict (slug) do nothing;

insert into public.notification_templates (key, channel, category, subject, body) values
  ('booking_requested', 'email', 'transactional', 'We''ve got your request: {{service}}', E'Hi {{first_name}},\n\nWe''re asking local partners about your {{service}} on {{date_long}} at {{price}}. Reference {{reference}}.\n\nNothing has been charged. We''ll email you as soon as a partner accepts.\n\nTrack it here: {{link}}\n\nROTA'),
  ('booking_accepted_pay', 'email', 'transactional', '{{partner}} can do your {{service}}: one step left', E'Hi {{first_name}},\n\n{{partner}} has accepted your {{service}} on {{date_long}}. Set up payment of {{price}} to confirm it. We hold the slot for a limited time.\n\nConfirm here: {{link}}\n\nROTA'),
  ('booking_accepted_pay', 'sms', 'transactional', null, 'ROTA: {{partner}} accepted your {{service}} on {{date}}. Set up payment to confirm: {{link}}'),
  ('booking_confirmed', 'email', 'transactional', 'Booked: {{service}} on {{date_long}}', E'Hi {{first_name}},\n\n{{partner}} will do your {{service}} on {{date_long}} at {{price}}.\n\n{{partner}} is an independent business and is responsible for the work. You can message them, move or cancel the booking here: {{link}}\n\nROTA'),
  ('booking_unfilled', 'email', 'transactional', 'We couldn''t find a partner for your {{service}}', E'Hi {{first_name}},\n\nSorry, no partner was able to take your {{service}} request ({{reference}}). You haven''t been charged.\n\nTry another date or partner: {{link}}\n\nROTA'),
  ('plan_started', 'email', 'transactional', 'Your {{service}} plan has started', E'Hi {{first_name}},\n\n{{partner}} will do your {{service}}. The first visit is {{date_long}}. You pay {{price}} by Direct Debit after each completed visit.\n\nPause, move, skip or cancel here: {{link}}\n\nROTA'),
  ('plan_cancelled', 'email', 'transactional', 'Your {{service}} plan is cancelled', E'Hi {{first_name}},\n\nYour {{service}} plan is cancelled and no more visits are booked. Any other ROTA services carry on as normal.\n\nROTA'),
  ('visit_reminder', 'email', 'transactional', 'Tomorrow: {{service}}', E'Hi {{first_name}},\n\nYour {{service}} is tomorrow ({{date}}). Please make sure your partner can get to where they need to be.\n\nDetails: {{link}}\n\nROTA'),
  ('visit_reminder', 'sms', 'transactional', null, 'ROTA: your {{service}} is tomorrow ({{date}}). Details: {{link}}'),
  ('visit_completed', 'email', 'transactional', 'Done: {{service}}', E'Hi {{first_name}},\n\nYour partner marked your {{service}} as completed today at {{time}}.\n\nSee the details, leave a review or report a problem: {{link}}\n\nROTA'),
  ('visit_completed', 'sms', 'transactional', null, 'ROTA: your {{service}} was completed today at {{time}}. {{link}}'),
  ('visit_failed', 'email', 'transactional', 'Your {{service}} couldn''t go ahead', E'Hi {{first_name}},\n\nYour partner couldn''t complete your {{service}} today: {{reason}}.\n\nYou can report a problem or rearrange here: {{link}}\n\nROTA'),
  ('visit_moved', 'email', 'transactional', 'Your {{service}} has moved to {{to_date}}', E'Hi {{first_name}},\n\nYour partner has moved your {{service}} from {{from_date}} to {{to_date}}. Reason: {{reason}}\n\nIf that doesn''t suit you, change it here: {{link}}\n\nROTA'),
  ('booking_message', 'email', 'transactional', 'New message about {{service}}', E'Hi {{first_name}},\n\nYou have a new message about {{service}}. Read and reply here: {{link}}\n\nROTA'),
  ('ticket_reply', 'email', 'transactional', 'Update on your report {{reference}}', E'Hi {{first_name}},\n\nWe''ve replied to your report {{reference}}:\n\n{{message}}\n\nSee it here: {{link}}\n\nROTA'),
  ('partner_new_request', 'email', 'transactional', 'New request: {{service}} in {{district}}', E'Hi {{first_name}},\n\nA customer in {{district}} wants {{service}} on {{date_long}}. See the details and accept or decline: {{portal_url}}/requests\n\nROTA'),
  ('partner_new_request', 'sms', 'transactional', null, 'ROTA: new {{service}} request in {{district}} for {{date}}. Accept or decline: {{portal_url}}/requests'),
  ('partner_booking_confirmed', 'email', 'transactional', 'Confirmed: {{service}} on {{date_long}}', E'Hi {{first_name}},\n\nThe customer has confirmed. {{service}} is booked for {{date_long}}. The address appears in your jobs shortly before the visit.\n\n{{portal_url}}\n\nROTA'),
  ('partner_booking_cancelled', 'email', 'transactional', 'Cancelled: {{service}}', E'Hi {{first_name}},\n\nThe {{service}} booking for {{date}} has been cancelled and is off your schedule.\n\n{{portal_url}}\n\nROTA'),
  ('partner_plan_changed', 'email', 'transactional', 'Change to a {{service}} plan', E'Hi {{first_name}},\n\nA customer''s {{service}} plan has changed: {{change}}. Your schedule is up to date.\n\n{{portal_url}}\n\nROTA'),
  ('partner_visit_moved', 'email', 'transactional', '{{service}} moved to {{to_date}}', E'Hi {{first_name}},\n\nThe customer moved a {{service}} visit from {{from_date}} to {{to_date}}.\n\n{{portal_url}}\n\nROTA'),
  ('partner_approved', 'email', 'transactional', 'You''re a ROTA partner', E'Hi {{first_name}},\n\nYour application is approved. New requests for your approved services will now reach you. Set up payouts so we can pay you: {{portal_url}}/profile\n\nROTA'),
  ('partner_changes_needed', 'email', 'transactional', 'Your ROTA application needs a change', E'Hi {{first_name}},\n\nWe need something else before we can approve your application:\n\n{{note}}\n\nUpdate it here: {{app_url}}/partners/apply\n\nROTA'),
  ('partner_document_expiring', 'email', 'transactional', '{{document}} expires on {{date}}', E'Hi {{first_name}},\n\nYour {{document}} expires on {{date_long}}. Upload the renewal before then: requests stop for services that need it once it lapses.\n\n{{portal_url}}/documents\n\nROTA'),
  ('admin_partner_application', 'email', 'transactional', 'Partner application: {{business}}', E'{{business}} has submitted a partner application. Review it: {{app_url}}/admin/operators\n\nROTA'),
  ('admin_new_ticket', 'email', 'transactional', 'New report {{reference}}: {{kind}}', E'A new report needs attention. {{app_url}}/admin/tickets\n\nROTA')
on conflict (key, channel) do nothing;
-- One spelling of the brand in every message.
update public.notification_templates set subject = regexp_replace(subject, '\mRota\M', 'ROTA', 'g'), body = regexp_replace(body, '\mRota\M', 'ROTA', 'g');

