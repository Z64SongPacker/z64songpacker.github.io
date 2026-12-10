/* 
HOW TO DO DATA MANAGEMENT
We will be using: navigator.storage!

Store all banks in folders by game:
  oot/
    bank/
    sample/
  mm/
    bank/
    sample/

  custom/
    bank/   <- The user custom banks
    sample/ <- The user custom samples

TODO: HOW TO SEPARATE BY GAME!!!


MODAL
The modal appears when the user ask to add a new object. The process is:

Bank:
1. User asks for a bank
2. Modal shows all available banks for the selected game (or with a game selector)
3. User picks a bank
4. Modal returns that bank

Instrument:
1. User asks for an instrument
2. Modal shows all available instruments for the selected game
   - User can filter by name, bank, source
3. User picks an instrument
4. Modal returns that instrument

And so on with samples, envelopes, drums...

This shows me that we need to show a TABLE, so sorting is posible.

*/