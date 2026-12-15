-- Keep the existing provider ID, voting history and reward key. The old link
-- now redirects to this Minerank listing. TopG advertises a six-hour interval.
update public.vote_sites
set name = 'Minerank', url = 'https://www.minerank.com/realfiction'
where slug = 'servers-minecraft' and name = 'Servers-Minecraft'
  and url = 'https://servers-minecraft.net';

update public.vote_sites
set cooldown_hours = 6
where slug = 'topg' and cooldown_hours = 24;
