-- Serve the default hero image from the app itself (S-19, T-23). Only rows still using the original
-- Unsplash default are changed; a custom image chosen by the owner is left alone.
UPDATE "CafeSettings"
SET "heroImageUrl" = '/hero.jpg'
WHERE "heroImageUrl" = 'https://images.unsplash.com/photo-1542751371-adc38448a05e?auto=format&fit=crop&w=1200&q=85';
