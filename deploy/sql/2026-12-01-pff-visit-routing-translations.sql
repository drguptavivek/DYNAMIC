-- Correct only obsolete PFF visit-routing guidance in the existing global translations.
-- Each old value must match exactly; any concurrent/custom edit aborts the whole transaction.
-- No questionnaire answers, users, assignments, other forms or schema are changed.
BEGIN;
DO $pff_routing$
DECLARE
  patch record;
  affected integer;
BEGIN
  FOR patch IN
    SELECT * FROM (VALUES
      ('hi', ARRAY['pff_visit_type','choices','1']::text[], 'व्यक्तिगत रूप से [संक्षिप्त रूप का उपयोग करें]', 'व्यक्तिगत रूप से'),
      ('hi', ARRAY['pff_visit_type','choices','2']::text[], 'टेलीफ़ोनिक [लंबे फॉर्म का उपयोग करें]', 'टेलीफ़ोनिक'),
      ('kn', ARRAY['pff_visit_type','description']::text[], 'ನೇರ ಭೇಟಿಗೆ ಸಂಕ್ಷಿಪ್ತ ನಮೂನೆಯನ್ನು ಮತ್ತು ದೂರವಾಣಿ ಮೂಲಕದ ಭೇಟಿಗೆ ಪೂರ್ಣ ನಮೂನೆಯನ್ನು ಬಳಸಿ.', 'ನೇರ ಭೇಟಿಗೆ ಪೂರ್ಣ ನಮೂನೆಯನ್ನು ಮತ್ತು ಮಹಿಳೆ ಮನೆಯಲ್ಲಿರುವಾಗ ದೂರವಾಣಿ ಭೇಟಿಗೆ ಸಂಕ್ಷಿಪ್ತ ನಮೂನೆಯನ್ನು ಬಳಸಿ. ಸ್ಥಳಾಂತರಗೊಂಡಿರುವ ಅಥವಾ ತಾತ್ಕಾಲಿಕವಾಗಿ ದೂರವಿರುವ ಮಹಿಳೆಯರಿಗೆ ಪೂರ್ಣ ನಮೂನೆಯನ್ನು ಬಳಸಿ.'),
      ('kn', ARRAY['@text:@page:page_02_care_and_symptoms/elements/pff_short_form_stop_note:html','title']::text[], 'ಸಂಕ್ಷಿಪ್ತವಾದ ಮುಖಾಮುಖಿ ಸಂದರ್ಶನವು ಇಲ್ಲಿಗೆ ಮುಕ್ತಾಯಗೊಳ್ಳುತ್ತದೆ. 19ನೇ ಪ್ರಶ್ನೆಯ ನಂತರ ಫಾರ್ಮ್ ಅನ್ನು ಸಲ್ಲಿಸಿ.', 'ಸಂಕ್ಷಿಪ್ತ ದೂರವಾಣಿ ಸಂದರ್ಶನವು ಇಲ್ಲಿಗೆ ಮುಕ್ತಾಯಗೊಳ್ಳುತ್ತದೆ. 19ನೇ ಪ್ರಶ್ನೆಯ ನಂತರ ಫಾರ್ಮ್ ಅನ್ನು ಸಲ್ಲಿಸಿ.'),
      ('kn', ARRAY['pff_vital_migration_status_woman','description']::text[], 'ಈ ಮಹಿಳೆ ಮೃತಪಟ್ಟಿದ್ದರೆ, ಈ ನಮೂನೆಯನ್ನು ಭರ್ತಿ ಮಾಡುವುದನ್ನು ನಿಲ್ಲಿಸಿ ಮತ್ತು ಮುಂದಿನ ಕಾರ್ಯಗಳನ್ನು ಮುಕ್ತಾಯಗೊಳಿಸಿ. ಒಂದು ವೇಳೆ ಅವರು ಬೇರೆಡೆಗೆ ಸ್ಥಳಾಂತರಗೊಂಡಿದ್ದರೆ ಅಥವಾ ದೂರದಲ್ಲಿದ್ದರೆ, ದೂರವಾಣಿ ಮೂಲಕ ಭರ್ತಿ ಮಾಡುವ ಸಂಪೂರ್ಣ ನಮೂನೆಯನ್ನು ಮುಂದುವರಿಸಿ.', 'ಈ ಮಹಿಳೆ ಮೃತಪಟ್ಟಿದ್ದರೆ, ಈ ನಮೂನೆಯನ್ನು ಭರ್ತಿ ಮಾಡುವುದನ್ನು ನಿಲ್ಲಿಸಿ ಮತ್ತು ಮುಂದಿನ ಕಾರ್ಯಗಳನ್ನು ಮುಕ್ತಾಯಗೊಳಿಸಿ. ಒಂದು ವೇಳೆ ಅವರು ಬೇರೆಡೆಗೆ ಸ್ಥಳಾಂತರಗೊಂಡಿದ್ದರೆ ಅಥವಾ ದೂರದಲ್ಲಿದ್ದರೆ, ಸಂಪೂರ್ಣ ನಮೂನೆಯನ್ನು ಮುಂದುವರಿಸಿ.'),
      ('kn', ARRAY['pff_temporarily_away_status','description']::text[], 'ಅವಳು ತನ್ನ ಪೋಷಕರ ಮನೆಯಲ್ಲಿ ಅಥವಾ ಬೇರೆಲ್ಲಿಯಾದರೂ ಉಳಿದುಕೊಂಡಿದ್ದರೆ, ದೂರವಾಣಿ ಮೂಲಕ ಸಂಪರ್ಕಿಸುವ ಸಂಪೂರ್ಣ ವಿಧಾನವನ್ನು ಬಳಸಿ.', 'ಅವಳು ತನ್ನ ಪೋಷಕರ ಮನೆಯಲ್ಲಿ ಅಥವಾ ಬೇರೆಲ್ಲಿಯಾದರೂ ಉಳಿದುಕೊಂಡಿದ್ದರೆ, ಸಂಪೂರ್ಣ ನಮೂನೆಯನ್ನು ಬಳಸಿ.'),
      ('kn', ARRAY['@page:page_03_telephonic_symptoms','title']::text[], 'ದೂರವಾಣಿ ಮೂಲಕ ತಿಳಿಸಲಾದ ರೋಗಲಕ್ಷಣಗಳು', 'ಗರ್ಭಾವಸ್ಥೆಯ ರೋಗಲಕ್ಷಣಗಳು'),
      ('mr', ARRAY['pff_visit_type','choices','1']::text[], 'वैयक्तिकरित्या [संक्षिप्त फॉर्म वापरा]', 'वैयक्तिकरित्या'),
      ('mr', ARRAY['pff_visit_type','choices','2']::text[], 'दूरध्वनी [लाँग फॉर्म वापरा]', 'दूरध्वनी'),
      ('mr', ARRAY['pff_visit_type','description']::text[], 'प्रत्यक्ष भेटीसाठी संक्षिप्त स्वरूपाचा आणि दूरध्वनीद्वारे केलेल्या भेटीसाठी पूर्ण स्वरूपाचा वापर करा.', 'प्रत्यक्ष भेटीसाठी संपूर्ण फॉर्म वापरा. महिला घरी असल्यास दूरध्वनीवरील भेटीसाठी संक्षिप्त फॉर्म वापरा. स्थलांतरित किंवा तात्पुरती दूर असलेल्या महिलांसाठी संपूर्ण फॉर्म वापरा.'),
      ('mr', ARRAY['@text:@page:page_02_care_and_symptoms/elements/pff_short_form_stop_note:html','title']::text[], 'थोड्या कालावधीची प्रत्यक्ष मुलाखत इथे संपते. १९ व्या प्रश्नानंतर फॉर्म सबमिट करा.', 'दूरध्वनीवरील संक्षिप्त मुलाखत येथे संपते. १९ व्या प्रश्नानंतर फॉर्म सबमिट करा.'),
      ('mr', ARRAY['pff_vital_migration_status_woman','description']::text[], 'जर संबंधित स्त्रीचा मृत्यू झाला असेल, तर हा फॉर्म भरणे थांबवा आणि तिच्यासाठीची पुढील सर्व कामे बंद करा. जर ती दुसरीकडे स्थलांतरित झाली असेल किंवा सध्या उपलब्ध नसेल, तर दूरध्वनीद्वारे भरला जाणारा पूर्ण फॉर्म भरण्याची प्रक्रिया सुरू ठेवा.', 'जर संबंधित स्त्रीचा मृत्यू झाला असेल, तर हा फॉर्म भरणे थांबवा आणि तिच्यासाठीची पुढील सर्व कामे बंद करा. जर ती दुसरीकडे स्थलांतरित झाली असेल किंवा सध्या उपलब्ध नसेल, तर पूर्ण फॉर्म भरण्याची प्रक्रिया सुरू ठेवा.'),
      ('mr', ARRAY['pff_temporarily_away_status','description']::text[], 'जर ती तिच्या पालकांच्या घरी किंवा इतर कुठे राहत असेल, तर पूर्ण टेलिफोनिक फॉरमचा वापर करा.', 'जर ती तिच्या पालकांच्या घरी किंवा इतर कुठे राहत असेल, तर पूर्ण फॉरमचा वापर करा.'),
      ('mr', ARRAY['@page:page_03_telephonic_symptoms','title']::text[], 'दूरध्वनीद्वारे कळवलेली लक्षणे', 'गर्भावस्थेतील लक्षणे'),
      ('ta', ARRAY['pff_visit_type','choices','1']::text[], 'நேரில் [குறுகிய படிவத்தைப் பயன்படுத்தவும்]', 'நேரில்'),
      ('ta', ARRAY['pff_visit_type','choices','2']::text[], 'டெலிபோனிக் [நீண்ட வடிவத்தைப் பயன்படுத்தவும்]', 'டெலிபோனிக்'),
      ('te', ARRAY['pff_visit_type','choices','1']::text[], 'వ్యక్తిగతంగా [చిన్న ఫారమ్‌ని ఉపయోగించండి]', 'వ్యక్తిగతంగా'),
      ('te', ARRAY['pff_visit_type','choices','2']::text[], 'టెలిఫోనిక్ [దీర్ఘ రూపాన్ని ఉపయోగించండి]', 'టెలిఫోనిక్')
    ) AS changes(language_code, field_path, old_text, new_text)
  LOOP
    UPDATE form_language_translations
    SET translations_json = jsonb_set(translations_json, patch.field_path, to_jsonb(patch.new_text), false),
        updated_at = now()
    WHERE site_id = 0 AND form_code = 'PFF' AND language_code = patch.language_code
      AND translations_json #>> patch.field_path = patch.old_text;
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN
      RAISE EXCEPTION 'PFF routing text did not match: % %', patch.language_code, patch.field_path;
    END IF;
  END LOOP;
END;
$pff_routing$;
COMMIT;
