import React from 'react';

// Temporary New Year decoration. To remove: delete this file,
// remove its 2 lines from Dashboard.jsx and the "NEW YEAR" block from style.css.
export default function NewYearLights() {
    return (
        <div className="ny-wrap">
            <div className="ny-lights" aria-hidden="true">
                <ul>
                    {Array.from({ length: 60 }).map((_, i) => <li key={i} />)}
                </ul>
            </div>
            <div className="ny-banner">
                <b>✨     Happy New Year 2027      ✨</b>
                <span>Wishing you success, growth and good health — Team Good Credit Finance</span>
                <span>Vishal yadav , Sudhanshu Yadav</span>

            </div>
        </div>
    );
}