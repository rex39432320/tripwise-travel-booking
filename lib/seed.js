'use strict';
const CITIES = ['Bengaluru', 'Delhi', 'Mumbai', 'Goa', 'Hyderabad', 'Chennai', 'Kolkata'];
const SEAT_CAPACITY = 180;

// 16 departures a day x 7 days = 112 scheduled flights.
// [code, airline, from, to, departure (IST), minutes, stops, fare]
const SCHEDULE = [
  ['6E201', 'IndiGo', 'Bengaluru', 'Delhi', '06:15', 165, 0, 5200],
  ['AI505', 'Air India', 'Bengaluru', 'Delhi', '18:40', 250, 1, 4800],
  ['6E202', 'IndiGo', 'Delhi', 'Bengaluru', '09:30', 170, 0, 5350],
  ['QP131', 'Akasa Air', 'Delhi', 'Bengaluru', '21:10', 175, 0, 4950],
  ['AI640', 'Air India', 'Bengaluru', 'Mumbai', '08:00', 105, 0, 3900],
  ['6E641', 'IndiGo', 'Mumbai', 'Bengaluru', '19:20', 110, 0, 3750],
  ['QP210', 'Akasa Air', 'Delhi', 'Mumbai', '07:45', 135, 0, 4600],
  ['AI211', 'Air India', 'Mumbai', 'Delhi', '17:05', 140, 0, 4750],
  ['SG301', 'SpiceJet', 'Mumbai', 'Goa', '11:25', 75, 0, 2800],
  ['6E302', 'IndiGo', 'Goa', 'Mumbai', '15:50', 80, 0, 2950],
  ['6E410', 'IndiGo', 'Bengaluru', 'Hyderabad', '10:10', 70, 0, 2500],
  ['SG411', 'SpiceJet', 'Hyderabad', 'Bengaluru', '20:35', 75, 0, 2400],
  ['AI720', 'Air India', 'Delhi', 'Kolkata', '12:15', 130, 0, 4300],
  ['6E721', 'IndiGo', 'Kolkata', 'Delhi', '16:30', 140, 0, 4150],
  ['QP510', 'Akasa Air', 'Bengaluru', 'Chennai', '13:00', 60, 0, 2200],
  ['SG511', 'SpiceJet', 'Chennai', 'Bengaluru', '14:45', 65, 0, 2150],
];

// [id, name, city, stars, rating, price per night, rooms, amenities]
const HOTELS = [
  ['H01', 'Cubbon Park Residency', 'Bengaluru', 4, 4.3, 4500, 12, ['wifi', 'breakfast', 'parking']],
  ['H02', 'Indiranagar Budget Stay', 'Bengaluru', 2, 3.8, 950, 20, ['wifi']],
  ['H03', 'Lutyens Grand', 'Delhi', 5, 4.7, 11200, 8, ['wifi', 'breakfast', 'pool', 'spa', 'gym']],
  ['H04', 'Karol Bagh Inn', 'Delhi', 3, 4.0, 2800, 15, ['wifi', 'breakfast']],
  ['H05', 'Marine View Suites', 'Mumbai', 5, 4.6, 9800, 10, ['wifi', 'breakfast', 'pool', 'gym']],
  ['H06', 'Andheri Transit Hotel', 'Mumbai', 3, 3.9, 3200, 18, ['wifi', 'parking']],
  ['H07', 'Candolim Beach Resort', 'Goa', 4, 4.5, 6800, 14, ['wifi', 'breakfast', 'pool', 'parking']],
  ['H08', 'Anjuna Palm Villas', 'Goa', 5, 4.8, 12500, 6, ['wifi', 'breakfast', 'pool', 'spa']],
  ['H09', 'Panjim Heritage House', 'Goa', 3, 4.1, 2600, 9, ['wifi', 'breakfast']],
  ['H10', 'Charminar Courtyard', 'Hyderabad', 4, 4.2, 4100, 11, ['wifi', 'breakfast', 'gym']],
  ['H11', 'Marina Shore Hotel', 'Chennai', 4, 4.1, 3900, 13, ['wifi', 'pool', 'parking']],
  ['H12', 'Park Street Manor', 'Kolkata', 3, 4.0, 2400, 16, ['wifi', 'breakfast']],
];

module.exports = { CITIES, SEAT_CAPACITY, SCHEDULE, HOTELS };
