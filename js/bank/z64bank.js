import { alignTo16, Drum, Envelope, Instrument, TUNED_SAMPLE } from "./romtypes.js";
import { Z64Sample } from "./z64sample.js";

export class Z64Bank {
    instrumentSlots = [];
    instruments = [];
    sfx = [];
    drums = [];
    envelopes = [];    
    z64samples = [];

    // Only used for internal data management
    samples = [];
    books = [];
    loops = [];

    constructor(rom, bank, bankmeta){
        this.game = rom.game;

        if(bank){
            if(bank instanceof Uint8Array) bank = new DataView(bank.buffer, bank.byteOffset, bank.byteLength);
            if(bankmeta instanceof Uint8Array) bankmeta = new DataView(bankmeta.buffer, bankmeta.byteOffset, bankmeta.byteLength);

            // BANKMETA
            // Get all necessary info, since we'll need it to read the bank itself
            this.medium = bankmeta.getUint8(0);
            this.cachePolicy = bankmeta.getUint8(1);
            this.sampleBankId1 = bankmeta.getUint8(2);
            this.sampleBankId2 = bankmeta.getUint8(3);
            this.numInstruments = bankmeta.getUint8(4);
            this.numDrums = bankmeta.getUint8(5);
            this.numSfx = bankmeta.getUint16(6);

            // ZBANK
            // All offsets over here are relative to the bank, so we can use them directly as offsets for the reading!

            // INSTRUMENTS
            // This pointer list it's part of the header
            for(var i = 0; i < this.numInstruments; i++){
                var instrumentOffset = bank.getUint32(8 + (i * 4));
                var id = null;
                //console.log("Loading instrument at offset " + instrumentOffset.toString(16));

                if(instrumentOffset != 0){
                    var id = this.instruments.findIndex(e => e._offset == instrumentOffset);
                    if(id < 0) {
                        this.instruments.push(new Instrument(bank, instrumentOffset, this));
                        id = this.instruments.length - 1;
                        //console.log("Loading instrument from position: " + instrumentOffset.toString(16) + " with size: " + (this.instruments[id]?.size().toString(16)));
                    }
                }
                
                this.instrumentSlots[i] = id;
            }

            // DRUMS
            // This offset points to a sequential list of pointers for each drum
            var drumListOffset = bank.getUint32(0);
            if(drumListOffset != 0){
                for(var i = 0; i < this.numDrums; i++){
                    var drumOffset = bank.getUint32(drumListOffset + (i * 4));
                    if(drumOffset != 0){
                        this.drums[i] = new Drum(bank, drumOffset, this);
                    }
                }
            }

            // SFX
            // Inline tuned samples... readonly for now
            var sfxListOffset = bank.getUint32(4);
            console.log("sfxListOffset " + sfxListOffset.toString(16));
            if(sfxListOffset != 0){
                for(var i = 0; i < this.numSfx; i++){
                    var tunedSample = TUNED_SAMPLE.read(bank, sfxListOffset + (i * TUNED_SAMPLE.size()));
                    this.sfx[i] = tunedSample;
                    TUNED_SAMPLE.resolve(bank, tunedSample, this);
                }
            }

            // Now, convert all sample, book and loops into z64samples
            // Search each instrument, drum, and SFX and collect the sample's information
            var sampleBankId = rom.sampleTable.resolveAlias(this.sampleBankId1); // sampleBankId2 is never used in vanilla
            var sampleBank = rom.sampleBanks[sampleBankId];
            var sampleBankMetadata = rom.desc.sampleBanks[sampleBankId];

            this.samples.forEach((sample, i) => {
                // TODO: IF NOT FOUND, GET THE CUSTOM SAMPLE !
                if(sampleBank.samples.some(s => s.sampleBankId == sampleBankId && s.offset == sample.sampleAddr)) return;
                const waveform = new Uint8Array(sampleBank.bytes.buffer, sampleBank.bytes.byteOffset + sample.sampleAddr, sample.header.size);
                var z64Sample = new Z64Sample(
                    this.game,
                    sample,
                    this.books.find(b => b._offset == sample.book),
                    this.loops.find(l => l._offset == sample.loop),
                    sampleBankId,
                    waveform.toBase64()
                );
                if(sampleBankMetadata) z64Sample.displayName = sampleBankMetadata.samples[sample.sampleAddr];
                this.z64samples.push(z64Sample);
            });
        }

        console.log("BANK LOADED");
        console.log(this);
        /*for(var prop in this){
            console.dir(this[prop], { depth: null });
        }*/

        /*delete this.samples;
        delete this.books;
        delete this.loops;*/

        
    }

    isUnused(obj){
        if(obj instanceof Instrument){
            const instrumentIndex = this.instruments.findIndex(i => i._offset == obj._offset);
            return !this.instrumentSlots.includes(instrumentIndex);

        } else if(obj instanceof Z64Sample){
            return !this.drums.some(d => d.sample.sample == obj.offset) && !this.instruments.some(i =>
                i.lowPitchSample.sample == obj.offset ||
                i.normalPitchSample.sample == obj.offset ||
                i.highPitchSample.sample == obj.offset
            );

        } else if(obj instanceof Envelope){
            return !this.drums.some(d => d.envelope == obj._offset) && !this.instruments.some(i => i.envelope == obj._offset);
        }

        return false;
    }

    // Separates z64samples into sample + book + loop for .zbank writing
    unpackZ64Samples(){
        this.samples = [];
        this.books = [];
        this.loops = [];
        for(const z64Sample of this.z64samples){
            this.samples.push(z64Sample.sample);
            this.books.push(z64Sample.book);
            this.loops.push(z64Sample.loop);
        }
    }

    // Removes any unused object to reduce bank space
    optimize(){
        
    }

    writeBankMeta(){
        var out = new Uint8Array(8);
        var data = new DataView(out.buffer, out.byteOffset, out.byteLength);
        data.setUint8(0, this.medium);
        data.setUint8(1, this.cachePolicy);
        data.setUint8(2, this.sampleBankId1); // <--- SOLVE THESE FROM THE SAMPLES !!!
        data.setUint8(3, this.sampleBankId2);
        data.setUint8(4, this.instrumentSlots.length);
        data.setUint8(5, this.drums.length);
        data.setUint16(6, this.sfx.length);
        return out;
    }   

    writeZBank(){
        // Prepare the bank for export
        this.optimize();
        this.unpackZ64Samples();

        // First, we calculate their sizes, so we can resolve their offsets properly
        var drumListOffset = alignTo16(4 + 4 + (this.instrumentSlots.length * 4));
        var instrumentsOffset = alignTo16(drumListOffset + (this.drums.length * 4));
        var drumsOffset = instrumentsOffset + this.instruments.filter(i => i).reduce((p, c) => p + c.size(), 0);
        var envelopesOffset = drumsOffset + this.drums.reduce((p, c) => p + c.size(), 0);
        var samplesOffset = envelopesOffset + this.envelopes.reduce((p, c) => p + c.size(), 0);
        var booksOffset = samplesOffset + this.samples.reduce((p, c) => p + c.size(), 0);
        var loopsOffset = booksOffset + this.books.reduce((p, c) => p + c.size(), 0);
        var totalSize = loopsOffset + this.loops.reduce((p, c) => p + c.size(), 0);
        
        console.log("Building zbank with size " + totalSize);
        console.log("drumListOffset: " + drumListOffset.toString(16));
        console.log("instrumentsOffset: " + instrumentsOffset.toString(16));
        console.log("drumsOffset: " + drumsOffset.toString(16));
        console.log("envelopesOffset: " + envelopesOffset.toString(16));
        console.log("samplesOffset: " + samplesOffset.toString(16));
        console.log("booksOffset: " + booksOffset.toString(16));
        console.log("loopsOffset: " + loopsOffset.toString(16));

        var out = new Uint8Array(totalSize);
        var data = new DataView(out.buffer, out.byteOffset, out.byteLength);


        // We start with the leaf elements, going up by dependencies, so we can solve their offsets

        // 1. ----------------------------------------- Envelope, Book, Loop

        // ENVELOPES
        for(var envelope of this.envelopes){
            console.log("Adding envelope at position: " + envelopesOffset.toString(16));
            this.instruments.forEach(inst => {
                if(inst.envelope == envelope._offset) inst.envelope = envelopesOffset;
            });
            this.drums.forEach(drum => {
                if(drum.envelope == envelope._offset) drum.envelope = envelopesOffset;
            });
            envelope._offset = envelopesOffset;
            envelope.write(data, envelopesOffset);
            envelopesOffset += envelope.size();
        }

        // BOOKS
        for(var book of this.books){
            console.log("Adding book at position: " + booksOffset.toString(16));
            this.samples.forEach(sample => {
                if(sample.book == book._offset) sample.book = booksOffset;
            });
            book._offset = booksOffset;
            book.write(data, booksOffset);
            booksOffset += book.size();
        }

        // LOOPS
        for(var loop of this.loops){
            console.log("Adding loop at position: " + loopsOffset.toString(16));
            this.samples.forEach(sample => {
                if(sample.loop == loop._offset) sample.loop = loopsOffset;
            });
            loop._offset = loopsOffset;
            loop.write(data, loopsOffset);
            loopsOffset += loop.size();
        }


        // 2. ----------------------------------------- Sample

        // SAMPLE
        for(var sample of this.samples){
            console.log("Adding sample at position: " + samplesOffset.toString(16));
            this.instruments.forEach(inst => {
                if(inst.lowPitchSample.sample == sample._offset) inst.lowPitchSample.sample = samplesOffset;
                if(inst.normalPitchSample.sample == sample._offset) inst.normalPitchSample.sample = samplesOffset;
                if(inst.highPitchSample.sample == sample._offset) inst.highPitchSample.sample = samplesOffset;
            });
            this.drums.forEach(drum => {
                if(drum.sample.sample == sample._offset) drum.sample.sample = samplesOffset;
            });
            sample._offset = samplesOffset;
            sample.write(data, samplesOffset);
            samplesOffset += sample.size();
        }


        // 3. ----------------------------------------- Instrument, Drum

        // INSTRUMENTS
        for(var instrument of this.instruments){
            console.log("Adding instrument at position: " + instrumentsOffset.toString(16));
            instrument._offset = instrumentsOffset;

            instrument.write(data, instrumentsOffset);
            instrumentsOffset += instrument.size();
        }

        // DRUMS
        for(var drum of this.drums){
            console.log("Adding drum at position: " + drumsOffset.toString(16));
            drum._offset = drumsOffset;

            drum.write(data, drumsOffset);
            drumsOffset += drum.size();
        }


        // 3. ----------------------------------------- Header

        // HEADER
        data.setUint32(0, drumListOffset); // Drum list offset
        data.setUint32(4, 0); // SFX list offset
        for(var i = 0; i < this.instrumentSlots.length; i++){
            var instrumentIndex = this.instrumentSlots[i];
            if(instrumentIndex != null){
                console.log(`Adding instrument slot ${i} with instrument at position ${instrumentIndex} with offset ${this.instruments[instrumentIndex]._offset}`);
                data.setUint32(8 + (i * 4), this.instruments[instrumentIndex]._offset); // Instrument offsets
            }
        }

        // DRUM LIST
        for(var i = 0; i < this.drums.length; i++){
            data.setUint32(drumListOffset + (i * 4), this.drums[i]._offset);
        }

        // SFX LIST
        // None, we'll not implement it right now... Don't even know if it's safe to do so
        
        return out;
    }

    get name(){
        return this.displayName || "Bank";
    }

    static fromJSON(data){
        const obj = Object.create(this.prototype);
        for(const [key, value] of Object.entries(data)){
            if(key == "instruments") obj.instruments = value.map(i => Instrument.fromJSON(i));
            else if(key == "drums") obj.drums = value.map(d => Drum.fromJSON(d));
            else if(key == "envelopes") obj.envelopes = value.map(e => Envelope.fromJSON(e));
            else if(key == "z64samples") obj.z64samples = value.map(s => Z64Sample.fromJSON(s));
            else obj[key] = value;
        }
        return obj;
    }
}
