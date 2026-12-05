/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import featureCards from "./feature-cards.json" with { type: "json" };
import policyNotes from "./policy-notes.json" with { type: "json" };
import plans from "./plans.json" with { type: "json" };
import founders from "./founders.json" with { type: "json" };
import hero from "./hero.json" with { type: "json" };
import experienceSection from "./experience-section.json" with { type: "json" };
import plansSection from "./plans-section.json" with { type: "json" };
import conciergeSection from "./concierge-section.json" with { type: "json" };
import contact from "./contact.json" with { type: "json" };
import enquiryPopup from "./enquiry-popup.json" with { type: "json" };
import callbackWidget from "./callback-widget.json" with { type: "json" };

const homeContent = {
  schemaVersion: 1,
  content: {
    ...featureCards,
    ...policyNotes,
    ...plans,
    ...founders,
    ...hero,
    ...experienceSection,
    ...plansSection,
    ...conciergeSection,
    ...contact,
    ...enquiryPopup,
    ...callbackWidget,
  },
};

export default homeContent;
