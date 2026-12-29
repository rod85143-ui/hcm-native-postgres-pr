-- =============================================================================
-- HCM-T15: Fix manager_id for pilot staff employees (EMP-0016 through EMP-0020).
--
-- These staff records were created without manager_id, making them invisible
-- to any manager's reporting scope on Team Calendar and Approval Dashboard.
-- Assign each to a pilot manager:
--   EMP-0016, EMP-0017 -> EMP-0013 Bilal Ahmed (Manager)
--   EMP-0018           -> EMP-0014 Ayesha Siddiqui (Manager)
--   EMP-0019, EMP-0020 -> EMP-0015 Usman Tariq (Manager)
-- =============================================================================

update public.employees
set manager_id = '14ff4aa1-b587-5b84-8eb0-7ec07e84aec1'  -- EMP-0013 Bilal Ahmed
where employee_code = 'EMP-0016';

update public.employees
set manager_id = '14ff4aa1-b587-5b84-8eb0-7ec07e84aec1'  -- EMP-0013 Bilal Ahmed
where employee_code = 'EMP-0017';

update public.employees
set manager_id = 'eabc6fb0-688d-508d-bf8d-c0061d33b9ad'  -- EMP-0014 Ayesha Siddiqui
where employee_code = 'EMP-0018';

update public.employees
set manager_id = 'e8ade9d9-b249-5e32-aaf4-ec28b862a9e8'  -- EMP-0015 Usman Tariq
where employee_code = 'EMP-0019';

update public.employees
set manager_id = 'e8ade9d9-b249-5e32-aaf4-ec28b862a9e8'  -- EMP-0015 Usman Tariq
where employee_code = 'EMP-0020';
