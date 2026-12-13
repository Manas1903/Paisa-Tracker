-- Monthly salary + Flexipay from the profile menu: the "left to spend" income when that month's salary isn't logged yet; × 12 for the year.
alter table public.profiles
  add column monthly_salary numeric(12, 2) check (monthly_salary is null or monthly_salary >= 0),
  add column monthly_flexipay numeric(12, 2) check (monthly_flexipay is null or monthly_flexipay >= 0);
